package terminals

import (
	"context"
	"encoding/base64"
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
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store"
	"github.com/interfaces-lab/nyte/server/tree"
)

const (
	logLimit = 2 << 20

	eventLimit = 64 << 10

	idleCompressAfter = 30 * time.Second
)

type terminal struct {
	// Terminal holds listed metadata guarded by Terminals.mu (ID, Folder,
	// Command, Epoch, PID, StartedAt are immutable after launch/Recover).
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

	// changed and resumeDir are guarded by Terminals.mu.
	changed   Cursor
	resumeDir string

	// mu guards all per-terminal hot-path state: output ring, emulator,
	// attached lanes, cached encoders, and exit/size mirrors. Never acquire
	// Terminals.mu while holding mu.
	mu sync.Mutex

	ring       ringBuf
	end        int64
	done       bool
	wrote      chan struct{}
	hasWaiters bool

	screen  *libghostty.Terminal
	heldBuf [utf8.UTFMax]byte
	heldLen int

	keyEncoder   *libghostty.KeyEncoder
	keyEvent     *libghostty.KeyEvent
	mouseEncoder *libghostty.MouseEncoder
	mouseEvent   *libghostty.MouseEvent

	// Clients attached over /api/data, in the order they attached. The
	// terminal takes the size of the one that owns it: see owner.
	lanes  []*lane
	claims []string
	base   size

	// Mirror of current size and exit state under mu so hot paths never touch Terminals.mu.
	cols        uint16
	rows        uint16
	exitedFlag  bool
	hasExitCode bool
	exitCode    int32
	exitedAt    time.Time

	// resized is the output offset where the last change of size fell.
	resized int64

	lastOutput time.Time
	compressed bool
	lastPgrp   int
}

type viewer struct {
	at int64
}

type outputParams struct {
	api.Object

	ID    id.Terminal `json:"id"`
	After *int64      `json:"after,omitzero"`
	Epoch *int64      `json:"epoch,omitzero"`
}

type Output struct {
	api.Object

	Offset   int64  `json:"offset"`
	Epoch    int64  `json:"epoch,omitzero"`
	Data     string `json:"data"`
	Reset    bool   `json:"reset,omitzero"`
	Snapshot string `json:"snapshot,omitzero"`
}

var errMidSequence = &api.Error{Code: api.CodeConflict, Message: "the terminal is in the middle of an escape sequence too long to send with its screen; read again once it ends"}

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

// closeResources releases the emulator and any cached encoders. Caller holds term.mu.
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

func (t *Terminals) run(term *terminal) {
	go t.wait(term)
	go t.follow(term)

	raw, _ := term.master.SyscallConn()
	buf := make([]byte, eventLimit)

	for {
		n, err := term.master.Read(buf)
		if n > 0 && err == nil && raw != nil && n < len(buf) {
			// Drain contiguous queued PTY bytes without blocking so output bursts
			// coalesce up to 64 KiB in a single lock, VTWrite, and lane wakeup.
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
			term.mu.Unlock()
			term.armSettle()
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

func (t *Terminals) follow(term *terminal) {
	ticker := time.NewTicker(followEvery)
	defer ticker.Stop()

	for {
		select {
		case <-ticker.C:
			t.readBusy(term, false)
			term.compressIfIdle()
		case <-term.exited:
			return
		}
	}
}

func (term *terminal) compressIfIdle() {
	term.mu.Lock()
	defer term.mu.Unlock()

	if term.screen == nil || term.compressed || term.lastOutput.IsZero() {
		return
	}
	if time.Since(term.lastOutput) < idleCompressAfter {
		return
	}
	res, err := term.screen.Compress(libghostty.TerminalCompressionIncremental)
	if err != nil || res == libghostty.TerminalCompressionComplete || res == libghostty.TerminalCompressionUnsupported {
		term.compressed = true
	}
}

func (t *Terminals) wait(term *terminal) {
	_ = term.cmd.Wait()
	close(term.returned)

	if err := term.launch.End(killAfter); err != nil {
		t.log.Error("couldn't end what a terminal's shell left running", "terminal", term.ID, "error", err)
	}

	_ = term.master.SetReadDeadline(time.Now().Add(drainFor))

	code := term.cmd.ProcessState.ExitCode()

	if err := t.store.Write(context.Background(), func(tx *store.Tx) error { return store.ExitTerminal(context.Background(), tx, term.ID, code) }); err != nil {
		t.log.Error("couldn't record a terminal's exit; after a restart it reads as lost", "terminal", term.ID, "code", code, "error", err)
	}

	now := time.Now()
	term.mu.Lock()
	term.exitedFlag = true
	term.hasExitCode = true
	term.exitCode = int32(code) //nolint:gosec // Exit codes fit in 32 bits.
	term.exitedAt = now
	term.mu.Unlock()

	t.mu.Lock()
	term.Exit = &Exit{Code: &code}
	term.Busy, term.Resume, term.resumeDir = false, nil, ""
	term.changed = t.advance()
	t.mu.Unlock()

	close(term.exited)
}

// record appends output to the ring buffer and feeds whole UTF-8 sequences to
// libghostty without allocating. Caller holds term.mu.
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

	term.lastOutput = time.Now()
	term.compressed = false
	term.wake()
}

// waitChan returns a channel that closes on the next wake. Caller holds term.mu.
func (term *terminal) waitChan() <-chan struct{} {
	term.hasWaiters = true
	return term.wrote
}

// wake notifies waiting viewers and lanes. Caller holds term.mu.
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

func (t *Terminals) attach(ctx context.Context, _ api.Owner, p outputParams, emit func(Output) error) (api.None, error) {
	term, err := t.find(p.ID)
	if err != nil {
		return api.None{}, err
	}

	watching, err := viewing(term, p)
	if err != nil {
		return api.None{}, err
	}

	var scratch []byte

	for {
		term.mu.Lock()
		output, err := term.next(watching, &scratch)
		ended := term.done && watching.at == term.end
		var wrote <-chan struct{}
		if err != nil || (output.Data == "" && !output.Reset) {
			wrote = term.waitChan()
		}
		term.mu.Unlock()

		if err != nil && !errors.Is(err, errMidSequence) {
			return api.None{}, err
		}

		if err == nil && (output.Data != "" || output.Reset) {
			if err := emit(output); err != nil {
				return api.None{}, err
			}

			continue
		}

		if ended {
			return api.None{}, nil
		}

		select {
		case <-wrote:
		case <-ctx.Done():
			return api.None{}, ctx.Err()
		}
	}
}

func (t *Terminals) read(_ context.Context, _ api.Owner, p outputParams) (Output, error) {
	term, err := t.find(p.ID)
	if err != nil {
		return Output{}, err
	}

	watching, err := viewing(term, p)
	if err != nil {
		return Output{}, err
	}

	var scratch []byte
	term.mu.Lock()
	defer term.mu.Unlock()

	return term.next(watching, &scratch)
}

func viewing(term *terminal, p outputParams) (*viewer, error) {
	switch {
	case p.After == nil:
		return &viewer{at: -1}, nil
	case p.Epoch == nil:
		return nil, &api.Error{Code: api.CodeBadRequest, Message: "after needs the epoch of the output it was read from"}
	case *p.Epoch != term.Epoch:
		return &viewer{at: -1}, nil
	}

	return &viewer{at: *p.After}, nil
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

func (term *terminal) next(watching *viewer, scratch *[]byte) (Output, error) {
	keptLen := term.ring.len()
	first := term.end - int64(keptLen)

	output := Output{Epoch: term.Epoch}

	if watching.at < first || watching.at > term.end {
		if term.screen != nil {
			snapshot, err := term.snapshotInto((*scratch)[:0])

			switch {
			case err == nil:
				*scratch = snapshot
				output.Snapshot = base64.StdEncoding.EncodeToString(snapshot)
			case !term.done:
				return Output{}, errMidSequence
			}
		}

		at := term.end - int64(term.heldLen)
		output.Reset, output.Offset, watching.at = true, at, at

		return output, nil
	}

	from := int(watching.at - first)
	to := min(keptLen, from+eventLimit)
	chunk := term.ring.appendRange((*scratch)[:0], from, to)
	*scratch = chunk

	if !term.done || watching.at+int64(len(chunk)) < term.end {
		chunk = chunk[:len(chunk)-partial(chunk)]
	}

	watching.at += int64(len(chunk))
	output.Offset = watching.at
	output.Data = strings.ToValidUTF8(string(chunk), "\uFFFD")

	return output, nil
}

// snapshotInto appends the libghostty snapshot to dst, growing dst once when needed.
// Caller holds term.mu.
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
