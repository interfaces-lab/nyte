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
	// logLimit is how much of a terminal's output the server keeps.
	logLimit = 2 << 20

	// eventLimit is the most output one read or one DATA frame carries.
	eventLimit = 64 << 10

	// idleCompressAfter is how long a terminal prints nothing before its
	// screen is compressed.
	idleCompressAfter = 30 * time.Second
)

// terminal is one terminal the server holds, running or exited.
type terminal struct {
	// Terminal is what terminals.watch says of it, guarded by Terminals.mu.
	// ID, Folder, Command, Epoch, PID and StartedAt never change after
	// launch or Recover. Columns, Rows and Exit change only while both
	// Terminals.mu and mu are held, so the hot path reads them under mu.
	Terminal

	cmd    *exec.Cmd
	master *os.File

	// launch tags every process the terminal starts, so the server can end
	// what they leave running.
	launch tree.Tree

	// returned closes when the process exits, and exited once the server
	// has ended what it left running and recorded how it ended.
	returned chan struct{}
	exited   chan struct{}

	// settle is the timer that looks at the foreground settleFor after
	// output or input. settleArmed says it is set, and settleStopped that
	// the terminal has exited and it is never set again.
	settleMu      sync.Mutex
	settle        *time.Timer
	settleStopped bool
	settleArmed   atomic.Bool

	// changed, resumeDir, guess and owners are guarded by Terminals.mu.
	changed   Cursor
	resumeDir string
	// guess is the command the arguments of the program in the foreground
	// say resumes it, as for claude, codex or opencode.
	guess *store.Resume
	// owners are the commands that processes in the terminal reported with
	// OSC 7577, which take the place of guess.
	owners []*resumeOwner

	// token is the Program Resume token of the terminal's process, empty
	// when the server takes no reports.
	token string

	alerts *alerts

	// mu guards what output changes: the kept output, the screen, the
	// lanes attached and the key and mouse encoders. Never take
	// Terminals.mu while holding mu.
	mu sync.Mutex

	// ring keeps the latest output, and end is the offset after its last
	// byte. done says the output has ended. wrote closes on the next change
	// when hasWaiters says someone waits on it.
	ring       ringBuf
	end        int64
	done       bool
	wrote      chan struct{}
	hasWaiters bool

	// screen follows the output. heldBuf holds the start of a character
	// the output hasn't finished yet, heldLen bytes of it.
	screen  *libghostty.Terminal
	heldBuf [utf8.UTFMax]byte
	heldLen int

	scanner oscScanner
	found   []sequence
	status  statusSet
	// resumes are the bodies of the OSC 7577 reports read, for run to
	// check outside mu.
	resumes [][]byte

	keyEncoder   *libghostty.KeyEncoder
	keyEvent     *libghostty.KeyEvent
	mouseEncoder *libghostty.MouseEncoder
	mouseEvent   *libghostty.MouseEvent

	// lanes are the clients attached over /api/data, in the order they
	// attached. claims are the clients that claimed the size, the latest
	// last, and base is the size terminals.start gave. The terminal takes
	// the size of the client that owns it, or base: see owner.
	lanes  []*lane
	claims []string
	base   size

	exitedAt time.Time

	// resized is the output offset where the last change of size fell.
	resized int64

	lastOutput time.Time
	compressed bool
	// lastGroup is the foreground process group the last look saw.
	lastGroup int
}

type outputParams struct {
	api.Object

	ID    id.Terminal `json:"id"`
	After *int64      `json:"after,omitzero"`
	Epoch *int64      `json:"epoch,omitzero"`
}

// Output is a stretch of a terminal's output, as terminals.read answers it.
// The method's description says what each field means.
type Output struct {
	api.Object

	Offset int64  `json:"offset"`
	Epoch  int64  `json:"epoch,omitzero"`
	Data   string `json:"data"`
	Reset  bool   `json:"reset,omitzero"`
}

var errMidSequence = errors.New("the terminal is in the middle of an escape sequence too long to send with its screen")

// armSettle sets the settle timer, unless it is set already or the terminal
// has exited.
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

// stopSettle stops the settle timer for good.
func (term *terminal) stopSettle() {
	term.settleMu.Lock()
	term.settleStopped = true
	if term.settle != nil {
		term.settle.Stop()
	}
	term.settleMu.Unlock()
}

// closeResources frees the screen and the key and mouse encoders. The
// caller holds term.mu.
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
}

// run reads term's output until its process has exited and the output is
// drained, and keeps it, feeds the screen and acts on what programs report.
func (t *Terminals) run(term *terminal) {
	go t.wait(term)
	go t.follow(term)

	raw, _ := term.master.SyscallConn()
	buf := make([]byte, eventLimit)

	for {
		n, err := term.master.Read(buf)
		if n > 0 && err == nil && raw != nil && n < len(buf) {
			// Read what else is waiting without blocking, up to 64 KiB, so a
			// burst of output is kept, drawn and sent to the lanes in one go.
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

	<-term.exited

	_ = term.master.Close()
	term.stopSettle()

	term.mu.Lock()
	defer term.mu.Unlock()

	term.done = true

	if term.screen != nil && term.heldLen > 0 {
		term.screen.VTWrite(term.heldBuf[:term.heldLen])
	}

	term.heldLen = 0
	term.wake()
}

// follow looks at term every followEvery until it exits: what runs in its
// foreground, whether the programs that said how to resume them still run,
// and whether its screen has been idle long enough to compress.
func (t *Terminals) follow(term *terminal) {
	ticker := time.NewTicker(followEvery)
	defer ticker.Stop()

	for {
		select {
		case <-ticker.C:
			t.readBusy(term, false)
			t.checkOwners(term)
			// A screen that has printed nothing for a while is compressed,
			// until it has nothing left to compress.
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

// wait waits for term's process to exit, ends what it left running, and
// records how it ended. While the server is going down, a terminal whose
// program can be resumed isn't recorded as exited, so the next server
// resumes it.
func (t *Terminals) wait(term *terminal) {
	_ = term.cmd.Wait()
	close(term.returned)

	if err := term.launch.End(killAfter); err != nil {
		t.log.Error("couldn't end what a terminal's shell left running", "terminal", term.ID, "error", err)
	}

	_ = term.master.SetReadDeadline(time.Now().Add(drainFor))

	code := term.cmd.ProcessState.ExitCode()

	t.mu.Lock()
	resume := term.Resume
	t.mu.Unlock()

	// A terminal whose program can be resumed ends with the server as one
	// lost would, so the next server resumes it.
	if t.closing.Load() && resume != nil {
		t.log.Info("keeping a terminal's program for the next server to resume", "terminal", term.ID, "resume", resume)
	} else if err := t.store.Write(context.Background(), func(tx *store.Tx) error { return store.ExitTerminal(context.Background(), tx, term.ID, code) }); err != nil {
		t.log.Error("couldn't record a terminal's exit; after a restart it reads as lost", "terminal", term.ID, "code", code, "error", err)
	}

	t.mu.Lock()
	term.mu.Lock()
	term.Exit, term.exitedAt = &Exit{Code: &code}, time.Now()
	term.mu.Unlock()
	term.Busy, term.Resume, term.resumeDir, term.guess, term.owners = false, nil, "", nil, nil
	term.changed = t.advance()
	t.mu.Unlock()

	t.changeStatus(term, (*statusSet).ended)

	close(term.exited)
}

// record keeps output and draws it on the screen. It holds back the start of
// a character the output splits until the rest comes, so the screen only
// ever gets whole characters. The caller holds term.mu.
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
					term.screen.VTWrite(join[:cut])
				}
				if take == len(rest) {
					term.heldLen = copy(term.heldBuf[:], join[cut:n])
					rest = nil
				} else {
					term.heldLen = 0
					term.screen.VTWrite(join[cut:n])
					rest = rest[take:]
				}
			} else {
				term.screen.VTWrite(join[:n])
				term.heldLen = 0
				rest = rest[take:]
			}
		}

		if len(rest) > 0 {
			rem := partial(rest)
			cut := len(rest) - rem
			if cut > 0 {
				term.screen.VTWrite(rest[:cut])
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

// heard acts on a sequence the terminal's program sent. Caller holds term.mu.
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

// changeStatus changes term's records with change, and shows what changed.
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

// waitChan returns a channel that closes on the next wake. The caller holds
// term.mu.
func (term *terminal) waitChan() <-chan struct{} {
	term.hasWaiters = true
	return term.wrote
}

// wake tells the lanes and anyone else waiting that something changed. The
// caller holds term.mu.
func (term *terminal) wake() {
	if !term.hasWaiters {
		return
	}
	close(term.wrote)
	term.wrote = make(chan struct{})
	term.hasWaiters = false
}

// hangUp sends SIGHUP to the terminal's process group, and SIGKILL
// killAfter later if it hasn't exited. It doesn't wait.
func (term *terminal) hangUp() {
	select {
	case <-term.exited:
		return
	default:
	}

	_ = syscall.Kill(-term.PID, syscall.SIGHUP)

	go func() {
		select {
		case <-term.exited:
		case <-time.After(killAfter):
			_ = syscall.Kill(-term.PID, syscall.SIGKILL)
		}
	}()
}

// control runs f on the file descriptor of the terminal's master side.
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

	kept := term.ring.len()
	first := term.end - int64(kept)
	at, reset := first, true
	if p.After != nil && *p.Epoch == term.Epoch && *p.After >= first && *p.After <= term.end {
		at, reset = *p.After, false
	}

	from := int(at - first)
	chunk := term.ring.appendRange(nil, from, min(kept, from+eventLimit))
	if !term.done || at+int64(len(chunk)) < term.end {
		chunk = chunk[:len(chunk)-partial(chunk)]
	}

	return Output{Offset: at + int64(len(chunk)), Epoch: term.Epoch, Data: strings.ToValidUTF8(string(chunk), "\uFFFD"), Reset: reset}, nil
}

// partial returns how many bytes at the end of output start a UTF-8
// character that isn't finished yet, or 0.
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

// snapshotInto appends a libghostty snapshot of the screen to dst. The
// caller holds term.mu.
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
