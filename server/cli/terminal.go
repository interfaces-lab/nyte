package cli

import (
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"os"
	"os/signal"
	"strings"
	"sync"
	"syscall"
	"unicode/utf8"

	"github.com/spf13/cobra"
	"go.mitchellh.com/libghostty"
	"golang.org/x/sys/unix"
	"golang.org/x/term"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/client"
	"github.com/interfaces-lab/nyte/server/connections"
	"github.com/interfaces-lab/nyte/server/internal/data"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/modules/terminals"
)

func terminalCommand(e *env) *cobra.Command {
	return group("terminal", "Use the Nyte server's terminals here",
		&cobra.Command{
			Use:   "attach <TERMINAL_ID>",
			Short: "Show a terminal here and type into it",
			Long: "nyte terminal attach draws the terminal's screen in this one, then shows\n" +
				"what its program prints and sends it what you type, until the program\n" +
				"exits or you press Ctrl+]. It exits with the program's exit code.\n\n" +
				"The terminal takes this one's size only when no other view, such as the\n" +
				"desktop app, has sized it. Ctrl+] leaves the program running.",
			Args: func(cmd *cobra.Command, args []string) error {
				if len(args) == 1 {
					return nil
				}
				return usageFor(cmd, cmd.CommandPath()+" takes one terminal ID")
			},
			Example: "  Watch and type into a background job an agent started:\n    nyte terminal attach term_<UUID>",
			RunE:    func(_ *cobra.Command, args []string) error { return e.attach(args[0]) },
		},
	)
}

const (
	frameAck      byte = 0x03
	frameSnapshot byte = 0x10
	frameData     byte = 0x11
	frameSize     byte = 0x12
	frameExit     byte = 0x13

	sizeRequest byte = 0
	sizeGive    byte = 2

	attachClient = "nyte-cli"
	nameLimit    = 64
	frameLimit   = 64 << 20
	ackEvery     = 512 << 10
	detachKey    = 0x1d
	detachKitty  = "\x1b[93;5u"
)

type ending string

const (
	endExited   ending = "exited"
	endUncoded  ending = "uncoded"
	endDetached ending = "detached"
	endStopped  ending = "stopped"
	endLost     ending = "lost"
)

type attachEnd struct {
	kind ending
	code int
	err  error
}

type attachment struct {
	e       *env
	control *client.Client
	lane    *data.Messages
	termID  id.Terminal
	keys    int
	ended   chan attachEnd

	at, acked int64
	shown     bool
}

func (e *env) attach(target string) error {
	var termID id.Terminal
	if err := termID.UnmarshalText([]byte(target)); err != nil {
		return usage(fmt.Sprintf("%q isn't a terminal ID, such as term_<UUID>", target), "nyte", "terminal", "attach", "--help")
	}

	keys, ok := e.stdin.(*os.File)
	if !ok || !isTerminal(keys) || !isTerminal(e.stdout) {
		return &failure{
			reason:   "usage",
			headline: "Can't attach to " + target + ": stdin and stdout aren't a terminal",
			next:     []step{{label: "See how to read its output instead", argv: []string{"nyte", "api", "describe", "terminals.read"}}},
		}
	}

	p, err := e.paths()
	if err != nil {
		return err
	}

	ctx, stop := stopOnSignal(stopSignals...)
	defer stop()

	control, err := client.Dial(ctx, p.owner)
	if err != nil {
		return unreachable(p, err)
	}
	defer func() { _ = control.Close() }()

	var ticket terminals.Ticket
	if err := control.Call(ctx, "terminals.connect", nil, &ticket); err != nil {
		return lostServer(p, "terminals.connect", err)
	}

	lane, err := data.DialMessages(ctx, connections.Client(p.owner), "ws://nyte"+data.Path, data.Terminal, ticket.Ticket, attachHello(termID), frameLimit)
	if err != nil {
		return lostServer(p, "terminals.connect", err)
	}
	defer func() { _ = lane.Close() }()

	fd := int(keys.Fd())
	cooked, err := term.MakeRaw(fd)
	if err != nil {
		return &failure{reason: "platform", headline: "Couldn't put this terminal in raw mode", rows: []row{{"Reason", printable(err.Error())}}}
	}

	a := &attachment{e: e, control: control, lane: lane, termID: termID, keys: fd, ended: make(chan attachEnd, 3)}
	end := a.run(ctx)

	_, _ = e.stdout.WriteString(restoreScreen)
	_ = term.Restore(fd, cooked)

	return a.finish(p, end)
}

func attachHello(termID id.Terminal) []byte {
	name, _ := os.Hostname()
	name = strings.ToValidUTF8(name[:min(len(name), nameLimit)], "")

	hello := binary.LittleEndian.AppendUint64(nil, 0)
	hello = binary.LittleEndian.AppendUint64(hello, ^uint64(0))
	hello = append(append(hello, byte(len(attachClient))), attachClient...)
	hello = append(append(hello, byte(len(name))), name...) //nolint:gosec // A name is at most nameLimit bytes.

	return append(hello, termID.String()...)
}

func (a *attachment) run(ctx context.Context) attachEnd {
	woken, wake, err := os.Pipe()
	if err != nil {
		return attachEnd{kind: endLost, err: err}
	}
	defer func() { _ = woken.Close() }()

	resized := make(chan os.Signal, 1)
	signal.Notify(resized, syscall.SIGWINCH)
	defer signal.Stop(resized)

	attached, detach := context.WithCancel(ctx)

	var wg sync.WaitGroup
	wg.Go(a.showFrames)
	wg.Go(func() { a.forwardKeys(attached, int(woken.Fd())) })
	wg.Go(func() { a.followSize(attached, resized) })

	var end attachEnd
	select {
	case end = <-a.ended:
	case <-ctx.Done():
		end = attachEnd{kind: endStopped}
	}

	detach()
	_ = wake.Close()
	_ = a.lane.Close()
	wg.Wait()

	return end
}

func (a *attachment) showFrames() {
	for {
		frame, err := a.lane.Read()
		if err != nil {
			a.ended <- attachEnd{kind: endLost, err: err}
			return
		}

		switch frame[0] {
		case frameSnapshot:
			err = a.showSnapshot(frame)
		case frameData:
			err = a.showData(frame)
		case frameExit:
			a.ended <- exitOf(frame)
			return
		}
		if err != nil {
			a.ended <- attachEnd{kind: endLost, err: err}
			return
		}
	}
}

const (
	restoreScreen = "\x1b[?1049l\x1b[!p\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[?1006l\x1b[?1004l\x1b[?2004l\x1b[=0u\x1b[?25h"
	clearScreen   = "\x1b[H\x1b[2J"
)

func (a *attachment) showSnapshot(frame []byte) error {
	if len(frame) < 17 {
		return errors.New("the server sent a SNAPSHOT that is cut short")
	}

	a.at = int64(binary.LittleEndian.Uint64(frame[9:])) //nolint:gosec // Offsets travel as two's complement.
	a.acked, a.shown = a.at, true

	screen, err := drawSnapshot(frame[17:])
	if err != nil {
		return err
	}

	_, err = a.e.stdout.WriteString(restoreScreen + clearScreen + screen)
	return err
}

func drawSnapshot(snapshot []byte) (string, error) {
	if len(snapshot) == 0 {
		return "", nil
	}

	decoder, err := libghostty.NewSnapshotDecoderBytes(snapshot)
	if err != nil {
		return "", err
	}
	defer decoder.Close()

	screen, err := decoder.Decode()
	if err != nil {
		return "", err
	}
	defer screen.Close()

	vt, err := libghostty.NewFormatter(screen,
		libghostty.WithFormatterFormat(libghostty.FormatterFormatVT),
		libghostty.WithFormatterExtras(libghostty.FormatterExtrasAll&^libghostty.FormatterExtraPalette))
	if err != nil {
		return "", err
	}
	defer vt.Close()

	return vt.FormatString()
}

func (a *attachment) showData(frame []byte) error {
	if len(frame) < 9 {
		return errors.New("the server sent a DATA frame that is cut short")
	}

	if _, err := a.e.stdout.Write(frame[9:]); err != nil {
		return err
	}

	a.at = int64(binary.LittleEndian.Uint64(frame[1:])) + int64(len(frame)-9) //nolint:gosec // Offsets travel as two's complement.
	if a.at-a.acked < ackEvery {
		return nil
	}

	a.acked = a.at
	return a.lane.Send(binary.LittleEndian.AppendUint64([]byte{frameAck}, uint64(a.at))) //nolint:gosec // Offsets are positive.
}

func exitOf(frame []byte) attachEnd {
	if len(frame) < 6 || frame[1] != 1 {
		return attachEnd{kind: endUncoded}
	}

	return attachEnd{kind: endExited, code: int(int32(binary.LittleEndian.Uint32(frame[2:])))} //nolint:gosec // Exit codes travel as two's complement.
}

func (a *attachment) forwardKeys(ctx context.Context, wake int) {
	var (
		chunk   = make([]byte, 4096)
		pending []byte
		ready   unix.FdSet
	)

	for {
		ready.Zero()
		ready.Set(a.keys)
		ready.Set(wake)
		_, err := unix.Select(max(a.keys, wake)+1, &ready, nil, nil, nil)
		if errors.Is(err, unix.EINTR) {
			continue
		}
		if err != nil {
			a.ended <- attachEnd{kind: endLost, err: err}
			return
		}
		if ready.IsSet(wake) {
			return
		}

		n, err := unix.Read(a.keys, chunk)
		if errors.Is(err, unix.EINTR) || errors.Is(err, unix.EAGAIN) {
			continue
		}
		if err != nil || n == 0 {
			a.ended <- attachEnd{kind: endDetached}
			return
		}

		pending = append(pending, chunk[:n]...)
		detach := bytes.IndexByte(pending, detachKey)
		if detach < 0 {
			detach = bytes.Index(pending, []byte(detachKitty))
		}
		if detach >= 0 {
			_ = a.write(ctx, pending[:detach])
			_ = a.lane.Send([]byte{frameSize, 0, 0, 0, 0, sizeGive})
			a.ended <- attachEnd{kind: endDetached}
			return
		}

		var whole []byte
		whole, pending = splitRune(pending)
		if err := a.write(ctx, whole); err != nil {
			if refused, ok := errors.AsType[*api.Error](err); !ok || refused.Code != api.CodeConflict {
				a.ended <- attachEnd{kind: endLost, err: err}
			}
			return
		}
	}
}

func splitRune(typed []byte) (whole, rest []byte) {
	for cut := len(typed) - 1; cut >= 0 && cut >= len(typed)-utf8.UTFMax; cut-- {
		if utf8.RuneStart(typed[cut]) {
			if utf8.FullRune(typed[cut:]) {
				return typed, nil
			}
			return typed[:cut], append([]byte(nil), typed[cut:]...)
		}
	}
	return typed, nil
}

func (a *attachment) write(ctx context.Context, typed []byte) error {
	if len(typed) == 0 {
		return nil
	}

	return a.control.Call(ctx, "terminals.write", struct {
		ID   id.Terminal `json:"id"`
		Data string      `json:"data"`
	}{a.termID, strings.ToValidUTF8(string(typed), string(utf8.RuneError))}, nil)
}

func (a *attachment) followSize(ctx context.Context, resized <-chan os.Signal) {
	for {
		columns, rows, err := term.GetSize(a.keys)
		if err == nil && columns > 0 && rows > 0 {
			frame := binary.LittleEndian.AppendUint16([]byte{frameSize}, uint16(min(columns, 0xffff)))
			frame = binary.LittleEndian.AppendUint16(frame, uint16(min(rows, 0xffff)))
			if a.lane.Send(append(frame, sizeRequest)) != nil {
				return
			}
		}

		select {
		case <-resized:
		case <-ctx.Done():
			return
		}
	}
}

func (a *attachment) finish(p paths, end attachEnd) error {
	switch end.kind {
	case endExited:
		if end.code == 0 {
			return nil
		}
		if end.code < 0 || end.code > 255 {
			return unfinished(exitFailed)
		}
		return unfinished(end.code)
	case endUncoded:
		return &failure{
			reason:   "failed",
			headline: "The program in " + a.termID.String() + " ended without an exit code",
			rows:     []row{{"Reason", "the Nyte server stopped while it ran"}},
			next:     []step{{label: "See how to start it again", argv: []string{"nyte", "api", "describe", "terminals.rerun"}}},
		}
	case endDetached:
		a.e.note("Detached from " + a.termID.String() + ". Its program is still running.")
		return nil
	case endStopped:
		return stopped("Detached from " + a.termID.String() + ".")
	}

	reason := end.err.Error()
	if reset, ok := errors.AsType[*data.ResetError](end.err); ok {
		reason = reset.Reason
	}
	headline := "Lost the connection to " + a.termID.String()
	if !a.shown {
		headline = "Couldn't attach to " + a.termID.String()
	}
	return &failure{
		reason:   "server_unreachable",
		headline: headline,
		rows:     []row{{"Home", p.home}, {"Server reported", printable(reason)}},
		next:     []step{{label: "See the terminals", argv: []string{"nyte", "api", "call", "terminals.watch", "--first"}}},
	}
}
