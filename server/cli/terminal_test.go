package cli_test

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/creack/pty"
	"golang.org/x/sys/unix"

	"github.com/interfaces-lab/nyte/server/client"
	"github.com/interfaces-lab/nyte/server/connections"
	"github.com/interfaces-lab/nyte/server/internal/data"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/modules/terminals"
)

const attachWithin = 10 * time.Second

type attached struct {
	t    *testing.T
	cmd  *exec.Cmd
	pane *os.File

	mu      sync.Mutex
	out     bytes.Buffer
	changed chan struct{}
	read    chan struct{}
}

func owner(t *testing.T, home string) *client.Client {
	t.Helper()

	conn, err := client.Dial(t.Context(), filepath.Join(home, "server", "nyte.sock"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = conn.Close() })

	return conn
}

func startTerminal(t *testing.T, conn *client.Client, command string) string {
	t.Helper()

	termID := id.NewTerminal().String()
	err := conn.Call(t.Context(), "terminals.start", map[string]any{"id": termID, "folder": t.TempDir(), "command": command, "columns": 80, "rows": 24}, nil)
	if err != nil {
		t.Fatal(err)
	}

	return termID
}

func attach(t *testing.T, home string, args ...string) *attached {
	t.Helper()

	pane, tty, err := pty.Open()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = pane.Close() })
	if err := pty.Setsize(pane, &pty.Winsize{Cols: 100, Rows: 30}); err != nil {
		t.Fatal(err)
	}

	a := &attached{t: t, pane: pane, changed: make(chan struct{}, 1), read: make(chan struct{})}
	wrapped := append([]string{"-c", `printf 'modes:%s\n' "$(stty -g)"; "$@"; code=$?; printf 'modes:%s\n' "$(stty -g)"; exit $code`, "sh", nyte, "terminal", "attach"}, args...)
	a.cmd = exec.CommandContext(t.Context(), "/bin/sh", append(wrapped, "--home", home)...)
	a.cmd.Stdin, a.cmd.Stdout, a.cmd.Stderr = tty, tty, tty
	a.cmd.SysProcAttr = &unix.SysProcAttr{Setsid: true, Setctty: true}
	err = a.cmd.Start()
	_ = tty.Close()
	if err != nil {
		t.Fatal(err)
	}

	go a.collect()

	return a
}

func (a *attached) collect() {
	defer close(a.read)

	chunk := make([]byte, 4096)
	for {
		n, err := a.pane.Read(chunk)
		a.mu.Lock()
		a.out.Write(chunk[:n])
		a.mu.Unlock()
		select {
		case a.changed <- struct{}{}:
		default:
		}
		if err != nil {
			return
		}
	}
}

func (a *attached) output() string {
	a.mu.Lock()
	defer a.mu.Unlock()

	return a.out.String()
}

func (a *attached) see(text string) {
	a.t.Helper()

	deadline := time.After(attachWithin)
	for !strings.Contains(a.output(), text) {
		select {
		case <-a.changed:
		case <-deadline:
			a.t.Fatalf("nyte terminal attach never showed %q; it showed %q", text, a.output())
		}
	}
}

func (a *attached) typed(keys string) {
	a.t.Helper()

	if _, err := a.pane.WriteString(keys); err != nil {
		a.t.Fatal(err)
	}
}

func (a *attached) exit() int {
	a.t.Helper()

	err := a.cmd.Wait()
	if exited, ok := errors.AsType[*exec.ExitError](err); ok {
		return exited.ExitCode()
	}
	if err != nil {
		a.t.Fatal(err)
	}

	return 0
}

func (a *attached) restored() bool {
	a.t.Helper()

	<-a.read
	modes := modesLine.FindAllStringSubmatch(a.output(), -1)
	if len(modes) != 2 {
		a.t.Fatalf("the shell around nyte terminal attach printed %d terminal modes, want 2: %q", len(modes), a.output())
	}

	before, after := withoutPending(modes[0][1]), withoutPending(modes[1][1])
	if before != after {
		a.t.Logf("modes before %s\nmodes after  %s", before, after)
	}

	return before == after
}

var (
	modesLine  = regexp.MustCompile(`modes:(\S+)`)
	localModes = regexp.MustCompile(`lflag=([0-9a-f]+)`)
)

// withoutPending clears PENDIN, which macOS sets on every switch back to
// canonical mode, from the local modes in a macOS stty -g line.
func withoutPending(modes string) string {
	return localModes.ReplaceAllStringFunc(modes, func(field string) string {
		flags, err := strconv.ParseUint(strings.TrimPrefix(field, "lflag="), 16, 64)
		if err != nil {
			return field
		}
		return "lflag=" + strconv.FormatUint(flags&^uint64(unix.PENDIN), 16)
	})
}

func waitForTerminal(t *testing.T, conn *client.Client, termID string, done func(terminals.Terminal) bool) terminals.Terminal {
	t.Helper()

	ctx, cancel := context.WithTimeout(t.Context(), attachWithin)
	defer cancel()

	var found terminals.Terminal
	errFound := errors.New("found")
	err := conn.Stream(ctx, "terminals.watch", nil, func(event jsontext.Value) error {
		var listed terminals.Listed
		if err := json.Unmarshal(event, &listed); err != nil {
			return err
		}
		for _, each := range listed.Terminals {
			if each.ID.String() == termID && done(each) {
				found = each
				return errFound
			}
		}
		return nil
	}, nil)
	if !errors.Is(err, errFound) {
		t.Fatalf("terminal %s never got there: %v; last seen %+v", termID, err, found)
	}

	return found
}

func TestTerminalAttachShowsTheScreenPassesKeysAndExitsWithTheProgramsCode(t *testing.T) {
	t.Parallel()

	home := serve(t)
	conn := owner(t, home)
	termID := startTerminal(t, conn, `printf 'before attach\r\n'; read line; printf 'got:%s\r\n' "$line"; exit 7`)

	a := attach(t, home, termID)
	a.see("before attach")
	a.typed("hello\r")
	a.see("got:hello")

	if code := a.exit(); code != 7 {
		t.Errorf("nyte terminal attach exited %d, want the program's 7; it showed %q", code, a.output())
	}
	if !a.restored() {
		t.Error("nyte terminal attach didn't restore the local terminal's modes")
	}
}

func TestTerminalAttachDetachesOnCtrlBracketAndLeavesTheProgramRunning(t *testing.T) {
	t.Parallel()

	home := serve(t)
	conn := owner(t, home)
	termID := startTerminal(t, conn, `printf 'waiting\r\n'; exec sleep 600`)

	a := attach(t, home, termID)
	a.see("waiting")
	a.typed("\x1d")

	if code := a.exit(); code != 0 {
		t.Errorf("nyte terminal attach exited %d after Ctrl+], want 0; it showed %q", code, a.output())
	}
	if !a.restored() {
		t.Error("nyte terminal attach didn't restore the local terminal's modes")
	}
	if out := a.output(); !strings.Contains(out, "Detached from "+termID) {
		t.Errorf("nyte terminal attach didn't say it detached; it showed %q", out)
	}

	waitForTerminal(t, conn, termID, func(found terminals.Terminal) bool { return found.Exit == nil })
}

func TestTerminalAttachRequestsItsSizeWithoutTakingItFromAnOwner(t *testing.T) {
	t.Parallel()

	home := serve(t)
	conn := owner(t, home)
	termID := startTerminal(t, conn, `printf 'sized\r\n'; while read line; do printf 'size:%s\r\n' "$(stty size)"; done`)

	a := attach(t, home, termID)
	a.see("sized")
	waitForTerminal(t, conn, termID, func(found terminals.Terminal) bool { return found.Columns == 100 && found.Rows == 30 })

	if err := pty.Setsize(a.pane, &pty.Winsize{Cols: 120, Rows: 40}); err != nil {
		t.Fatal(err)
	}
	waitForTerminal(t, conn, termID, func(found terminals.Terminal) bool { return found.Columns == 120 && found.Rows == 40 })

	desk := laneTo(t, home, termID)
	desk.size(90, 20, 1)
	waitForTerminal(t, conn, termID, func(found terminals.Terminal) bool { return found.Columns == 90 && found.Rows == 20 })

	if err := pty.Setsize(a.pane, &pty.Winsize{Cols: 110, Rows: 35}); err != nil {
		t.Fatal(err)
	}
	a.typed("x\r")
	a.see("size:20 90")

	desk.size(0, 0, 2)
	waitForTerminal(t, conn, termID, func(found terminals.Terminal) bool { return found.Columns == 110 && found.Rows == 35 })
}

type lane struct {
	t    *testing.T
	conn *data.Messages
}

func laneTo(t *testing.T, home, termID string) lane {
	t.Helper()

	conn := owner(t, home)
	var ticket terminals.Ticket
	if err := conn.Call(t.Context(), "terminals.connect", nil, &ticket); err != nil {
		t.Fatal(err)
	}

	hello := binary.LittleEndian.AppendUint64(nil, 0)
	hello = binary.LittleEndian.AppendUint64(hello, ^uint64(0))
	hello = append(append(append(hello, byte(len("desk"))), "desk"...), 0)
	hello = append(hello, termID...)

	messages, err := data.DialMessages(t.Context(), connections.Client(filepath.Join(home, "server", "nyte.sock")), "ws://nyte"+data.Path, data.Terminal, ticket.Ticket, hello, 64<<20)
	if err != nil {
		t.Fatal(err)
	}
	done := make(chan struct{})
	go func() {
		defer close(done)
		for {
			if _, err := messages.Read(); err != nil {
				return
			}
		}
	}()
	t.Cleanup(func() {
		_ = messages.Close()
		<-done
	})

	return lane{t: t, conn: messages}
}

func (l lane) size(columns, rows uint16, mode byte) {
	l.t.Helper()

	frame := binary.LittleEndian.AppendUint16([]byte{0x12}, columns)
	frame = binary.LittleEndian.AppendUint16(frame, rows)
	if err := l.conn.Send(append(frame, mode)); err != nil {
		l.t.Fatal(err)
	}
}

func TestTerminalAttachFailsForATerminalThatDoesntExist(t *testing.T) {
	t.Parallel()

	home := serve(t)
	termID := id.NewTerminal().String()

	a := attach(t, home, termID)
	if code := a.exit(); code != 1 {
		t.Errorf("nyte terminal attach exited %d for a missing terminal, want 1; it showed %q", code, a.output())
	}
	<-a.read
	if out := a.output(); !strings.Contains(out, "Couldn't attach to "+termID) {
		t.Errorf("nyte terminal attach didn't say it couldn't attach; it showed %q", out)
	}
}

func TestTerminalAttachNeedsATerminalHere(t *testing.T) {
	t.Parallel()

	_, stderr, code := runNyte(t, shortHome(t, "nt-"), "terminal", "attach", id.NewTerminal().String())
	if code != 2 || !strings.Contains(stderr, "Can't attach") {
		t.Errorf("nyte terminal attach without a TTY = exit %d:\n%s", code, stderr)
	}
}

func TestTerminalAttachRejectsAMalformedID(t *testing.T) {
	t.Parallel()

	_, stderr, code := runNyte(t, shortHome(t, "nt-"), "terminal", "attach", "nope")
	if code != 2 || !strings.Contains(stderr, `"nope" isn't a terminal ID`) {
		t.Errorf("nyte terminal attach nope = exit %d:\n%s", code, stderr)
	}
}
