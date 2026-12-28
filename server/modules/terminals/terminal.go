package terminals

import (
	"bytes"
	"context"
	"errors"
	"os"
	"os/exec"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
	"unicode/utf8"

	"go.mitchellh.com/libghostty"
	"golang.org/x/sys/unix"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/internal/tree"
	"github.com/interfaces-lab/nyte/server/store"
)

const (
	logLimit = 2 << 20

	eventLimit = 64 << 10

	idleCompressAfter = 30 * time.Second
)

type terminal struct {
	Terminal

	cmd    *exec.Cmd
	master *os.File

	launch tree.Tree

	returned chan struct{}
	exited   chan struct{}

	settleMu      sync.Mutex
	settle        *time.Timer
	settleStopped bool
	settleArmed   atomic.Bool

	changed   Cursor
	resumeDir string
	resuming  string
	guess     *store.Resume
	owners    []*resumeOwner

	token string

	alerts *alerts

	mu sync.Mutex

	ring        ringBuf
	finishedLog *finishedLog
	end         int64
	done        bool
	hungUp      atomic.Bool
	wrote       chan struct{}
	hasWaiters  bool

	screen   *libghostty.Terminal
	finished *finishedScreen
	heldBuf  [utf8.UTFMax]byte
	heldLen  int
	atLimit  []byte
	room     int

	scanner oscScanner
	found   []sequence
	status  statusSet
	resumes [][]byte

	keyEncoder   *libghostty.KeyEncoder
	keyEvent     *libghostty.KeyEvent
	mouseEncoder *libghostty.MouseEncoder
	mouseEvent   *libghostty.MouseEvent

	lanes  []*lane
	claims []string
	base   size

	exitedAt time.Time

	resized int64

	lastOutput time.Time
	compressed bool
	lastGroup  int
}

type outputParams struct {
	api.Object

	ID    id.Terminal `json:"id"`
	After *int64      `json:"after,omitzero"`
	Epoch *int64      `json:"epoch,omitzero"`
}

type Output struct {
	api.Object

	Offset int64  `json:"offset"`
	Epoch  int64  `json:"epoch,omitzero"`
	Data   string `json:"data"`
	Reset  bool   `json:"reset,omitzero"`
}

var errMidSequence = errors.New("the terminal is in the middle of an escape sequence too long to send with its screen")

func (term *terminal) armSettle() {
	if term.settleArmed.Load() {
		return
	}
	term.settleMu.Lock()
	if !term.settleStopped && term.settle != nil && !term.settleArmed.Swap(true) {
		term.settle.Reset(settleFor)
	}
	term.settleMu.Unlock()
}

func (term *terminal) stopSettle() {
	term.settleMu.Lock()
	term.settleStopped = true
	if term.settle != nil {
		term.settle.Stop()
	}
	term.settleMu.Unlock()
}

func (term *terminal) closeResources() {
	if term.keyEncoder != nil {
		term.keyEncoder.Close()
		term.keyEncoder = nil
	}
	if term.keyEvent != nil {
		term.keyEvent.Close()
		term.keyEvent = nil
	}
	if term.mouseEncoder != nil {
		term.mouseEncoder.Close()
		term.mouseEncoder = nil
	}
	if term.mouseEvent != nil {
		term.mouseEvent.Close()
		term.mouseEvent = nil
	}
	if term.screen != nil {
		term.screen.Close()
		term.screen = nil
	}
	term.finished, term.atLimit = nil, nil
}

func (t *Terminals) run(term *terminal) {
	ended := make(chan struct{})
	go func() {
		t.wait(term)
		close(ended)
	}()
	go t.follow(term)

	raw, _ := term.master.SyscallConn()
	buf := make([]byte, eventLimit)

	for {
		n, err := term.master.Read(buf)
		if n > 0 && err == nil && raw != nil && n < len(buf) {
			for n < len(buf) {
				var (
					more    int
					readErr error
				)
				ctrlErr := raw.Read(func(fd uintptr) bool {
					more, readErr = unix.Read(int(fd), buf[n:])
					return true
				})
				if ctrlErr != nil {
					break
				}
				if more > 0 {
					n += more
				}
				if readErr != nil {
					if errors.Is(readErr, syscall.EINTR) {
						continue
					}
					if errors.Is(readErr, syscall.EAGAIN) || errors.Is(readErr, syscall.EWOULDBLOCK) {
						break
					}
					err = readErr
					break
				}
				if more == 0 {
					break
				}
			}
		}

		if n > 0 {
			term.mu.Lock()
			term.record(buf[:n])
			changed, resumes := term.status.changed, term.resumes
			term.status.changed, term.resumes = false, nil
			term.mu.Unlock()
			term.armSettle()

			if changed {
				t.alert(term)
			}

			if len(resumes) > 0 {
				t.takeResumes(term, resumes)
			}
		}

		if err != nil {
			break
		}
	}

	<-ended

	_ = term.master.Close()
	term.stopSettle()

	term.mu.Lock()
	defer term.mu.Unlock()

	term.done = true

	if term.screen != nil && term.heldLen > 0 {
		term.feed(term.heldBuf[:term.heldLen])
	}

	term.heldLen = 0
	term.finishScreen()
	term.finishLog()
	term.wake()
	close(term.exited)
}

func (t *Terminals) follow(term *terminal) {
	ticker := time.NewTicker(followEvery)
	defer ticker.Stop()

	for {
		select {
		case <-ticker.C:
			t.readBusy(term, false)
			t.checkOwners(term)
			term.mu.Lock()
			if term.screen != nil && !term.compressed && !term.lastOutput.IsZero() && time.Since(term.lastOutput) >= idleCompressAfter {
				res, err := term.screen.Compress(libghostty.TerminalCompressionIncremental)
				term.compressed = err != nil || res == libghostty.TerminalCompressionComplete || res == libghostty.TerminalCompressionUnsupported
			}
			term.mu.Unlock()
		case <-term.exited:
			return
		}
	}
}

func (t *Terminals) wait(term *terminal) {
	_ = term.cmd.Wait()
	close(term.returned)

	if err := term.launch.End(killAfter); err != nil {
		t.log.Error("couldn't end what a terminal's shell left running", "terminal", term.ID, "error", err)
	}

	_ = term.master.SetReadDeadline(time.Now().Add(drainFor))

	var exit Exit

	// A terminal that ends with the server is left as running, so the next one resumes its program or reports its job.
	if !t.closing.Load() {
		exit.Code = new(term.cmd.ProcessState.ExitCode())
		if err := t.store.Write(context.Background(), func(tx *store.Tx) error { return store.ExitTerminal(context.Background(), tx, term.ID, *exit.Code) }); err != nil {
			t.log.Error("couldn't record a terminal's exit; after a restart it reads as lost", "terminal", term.ID, "code", *exit.Code, "error", err)
		}
	}

	t.mu.Lock()
	term.mu.Lock()
	term.Exit, term.exitedAt = &exit, time.Now()
	term.mu.Unlock()
	term.Busy, term.Resume, term.resumeDir, term.guess, term.owners = false, nil, "", nil, nil
	term.changed = t.advance()
	t.mu.Unlock()

	t.changeStatus(term, (*statusSet).ended)
}

func (term *terminal) record(output []byte) {
	term.ring.write(output)
	term.end += int64(len(output))

	if term.screen != nil {
		rest := output
		if term.heldLen > 0 {
			var join [2 * utf8.UTFMax]byte
			take := min(len(rest), utf8.UTFMax)
			n := copy(join[:], term.heldBuf[:term.heldLen])
			n += copy(join[n:], rest[:take])

			if rem := partial(join[:n]); rem > 0 {
				cut := n - rem
				if cut > 0 {
					term.feed(join[:cut])
				}
				if take == len(rest) {
					term.heldLen = copy(term.heldBuf[:], join[cut:n])
					rest = nil
				} else {
					term.heldLen = 0
					term.feed(join[cut:n])
					rest = rest[take:]
				}
			} else {
				term.feed(join[:n])
				term.heldLen = 0
				rest = rest[take:]
			}
		}

		if len(rest) > 0 {
			rem := partial(rest)
			cut := len(rest) - rem
			if cut > 0 {
				term.feed(rest[:cut])
			}
			term.heldLen = copy(term.heldBuf[:], rest[cut:])
		}
	} else {
		term.heldLen = 0
	}

	term.found = term.scanner.scan(output, term.found[:0])
	for _, seq := range term.found {
		term.heard(seq)
	}

	term.lastOutput = time.Now()
	term.compressed = false
	term.wake()
}

func (term *terminal) feed(output []byte) {
	for len(output) > term.room {
		held, err := term.screen.ContinuationBuf(nil)
		if err != nil && !errors.Is(err, libghostty.ErrOutOfSpace) {
			break
		}

		term.atLimit, term.room = nil, continuationLimit-held
		if term.room == 0 {
			term.atLimit, _ = term.screen.Snapshot()

			break
		}

		cut := min(len(output), term.room)
		term.screen.VTWrite(output[:cut])
		output, term.room = output[cut:], term.room-cut
	}

	term.room = max(0, term.room-len(output))
	term.screen.VTWrite(output)
}

func (term *terminal) heard(seq sequence) {
	switch {
	case seq.kind == sequenceReset:
		term.status.keep(func(statusRecord) bool { return false })
	case bytes.HasPrefix(seq.body, []byte("7501;")):
		if report, ok := parseStatus(seq.body[len("7501;"):]); ok {
			report.record.group, _ = foreground(term)
			term.status.apply(report)
		}
	case string(seq.body) == "133;A" || bytes.HasPrefix(seq.body, []byte("133;A;")):
		term.status.ended()
	case bytes.HasPrefix(seq.body, []byte("7577;")) && term.token != "":
		term.resumes = append(term.resumes, seq.body[len("7577;"):])
	}
}

func (t *Terminals) changeStatus(term *terminal, change func(*statusSet)) {
	term.mu.Lock()
	change(&term.status)
	changed := term.status.changed
	term.status.changed = false
	term.mu.Unlock()

	if changed {
		t.alert(term)
	}
}

func (term *terminal) waitChan() <-chan struct{} {
	term.hasWaiters = true
	return term.wrote
}

func (term *terminal) wake() {
	if !term.hasWaiters {
		return
	}
	close(term.wrote)
	term.wrote = make(chan struct{})
	term.hasWaiters = false
}

func (term *terminal) hangUp() {
	select {
	case <-term.exited:
		return
	default:
	}

	term.hungUp.Store(true)
	_ = syscall.Kill(-term.PID, syscall.SIGHUP)

	go func() {
		select {
		case <-term.exited:
		case <-time.After(killAfter):
			_ = syscall.Kill(-term.PID, syscall.SIGKILL)
		}
	}()
}

func (term *terminal) control(f func(fd int) error) error {
	raw, err := term.master.SyscallConn()
	if err != nil {
		return err
	}

	var failed error

	if err := raw.Control(func(fd uintptr) { failed = f(int(fd)) }); err != nil {
		return err
	}

	return failed
}

func (t *Terminals) read(_ context.Context, _ api.Owner, p outputParams) (Output, error) {
	term, err := t.find(p.ID)
	if err != nil {
		return Output{}, err
	}
	if p.After != nil && p.Epoch == nil {
		return Output{}, &api.Error{Code: api.CodeBadRequest, Message: "after needs the epoch of the output it was read from"}
	}

	term.mu.Lock()
	defer term.mu.Unlock()

	kept := term.logLen()
	first := term.end - int64(kept)
	at, reset := first, true
	if p.After != nil && *p.Epoch == term.Epoch && *p.After >= first && *p.After <= term.end {
		at, reset = *p.After, false
	}

	from := int(at - first)
	chunk, err := term.appendLog(nil, from, min(kept, from+eventLimit))
	if err != nil {
		return Output{}, err
	}
	if !term.done || at+int64(len(chunk)) < term.end {
		chunk = chunk[:len(chunk)-partial(chunk)]
	}

	return Output{Offset: at + int64(len(chunk)), Epoch: term.Epoch, Data: strings.ToValidUTF8(string(chunk), "\uFFFD"), Reset: reset}, nil
}

func partial(output []byte) int {
	for i := len(output) - 1; i >= 0 && i > len(output)-utf8.UTFMax; i-- {
		if utf8.RuneStart(output[i]) {
			if !utf8.FullRune(output[i:]) {
				return len(output) - i
			}

			return 0
		}
	}

	return 0
}

func (term *terminal) appendSnapshot(dst []byte) ([]byte, error) {
	switch {
	case term.finished != nil:
		return term.finished.appendSnapshot(dst)
	case term.screen != nil:
		snapshot, err := term.snapshotInto(dst)

		switch {
		case err == nil:
		case term.atLimit != nil:
			snapshot = append(snapshot, term.atLimit...)
		case !term.done:
			return snapshot, errMidSequence
		}

		return snapshot, nil
	}

	return dst, nil
}

func (term *terminal) snapshotInto(dst []byte) ([]byte, error) {
	base := len(dst)
	avail := dst[base:cap(dst)]
	n, err := term.screen.SnapshotBuf(avail)
	if errors.Is(err, libghostty.ErrOutOfSpace) {
		grown := make([]byte, base+n)
		copy(grown, dst[:base])
		dst = grown
		n, err = term.screen.SnapshotBuf(dst[base:])
	}
	if err != nil {
		return dst[:base], err
	}
	return dst[:base+n], nil
}
