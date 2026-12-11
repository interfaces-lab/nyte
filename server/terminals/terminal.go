package terminals

import (
	"context"
	"encoding/base64"
	"errors"
	"os"
	"os/exec"
	"slices"
	"strings"
	"syscall"
	"time"
	"unicode/utf8"

	"go.mitchellh.com/libghostty"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store"
	"github.com/interfaces-lab/nyte/server/tree"
)

const (
	logLimit = 2 << 20

	eventLimit = 64 << 10
)

type terminal struct {
	Terminal

	cmd    *exec.Cmd
	master *os.File

	launch tree.Tree

	returned chan struct{}
	exited   chan struct{}

	settle *time.Timer

	changed Cursor

	log   []byte
	end   int64
	done  bool
	wrote chan struct{}

	screen *libghostty.Terminal
	held   []byte

	resumeDir string

	viewers map[*viewer]bool
	viewed  chan struct{}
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

func (t *Terminals) run(term *terminal) {
	go t.wait(term)
	go t.follow(term)

	buf := make([]byte, 32<<10)

	for {
		t.pace(term)

		n, err := term.master.Read(buf)
		if n > 0 {
			t.mu.Lock()
			term.record(buf[:n])
			t.mu.Unlock()
		}

		if err != nil {
			break
		}
	}

	<-term.exited

	_ = term.master.Close()
	term.settle.Stop()

	t.mu.Lock()
	defer t.mu.Unlock()

	term.done = true

	if term.screen != nil {
		term.screen.VTWrite(term.held)
	}

	term.held = nil
	term.wake()
}

func (t *Terminals) follow(term *terminal) {
	ticker := time.NewTicker(followEvery)
	defer ticker.Stop()

	for {
		select {
		case <-ticker.C:
			t.readBusy(term)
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

	code := term.cmd.ProcessState.ExitCode()

	if err := t.store.Write(context.Background(), func(tx *store.Tx) error { return store.ExitTerminal(context.Background(), tx, term.ID, code) }); err != nil {
		t.log.Error("couldn't record a terminal's exit; after a restart it reads as lost", "terminal", term.ID, "code", code, "error", err)
	}

	t.mu.Lock()
	term.Exit = &Exit{Code: &code}
	term.Busy, term.Resume, term.resumeDir = false, nil, ""
	term.changed = t.advance()
	t.mu.Unlock()

	close(term.exited)
}

func (t *Terminals) pace(term *terminal) {
	for {
		t.mu.Lock()

		behind := len(term.viewers) > 0

		for watching := range term.viewers {
			if term.end-watching.at <= logLimit/2 {
				behind = false
			}
		}

		viewed := term.viewed
		t.mu.Unlock()

		if !behind {
			return
		}

		select {
		case <-viewed:
		case <-term.exited:
			return
		}
	}
}

func (term *terminal) record(output []byte) {
	term.log = append(term.log, output...)
	term.end += int64(len(output))

	whole := output
	if len(term.held) > 0 {
		whole = slices.Concat(term.held, output)
	}

	cut := len(whole) - partial(whole)

	if term.screen != nil {
		term.screen.VTWrite(whole[:cut])
	}

	term.held = append([]byte(nil), whole[cut:]...)

	if len(term.log) > 2*logLimit {
		term.log = term.log[:copy(term.log, term.log[len(term.log)-logLimit:])]
	}

	term.wake()
	term.settle.Reset(settleFor)
}

func (term *terminal) wake() {
	close(term.wrote)
	term.wrote = make(chan struct{})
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

	t.mu.Lock()
	term.viewers[watching] = true
	t.mu.Unlock()

	defer func() {
		t.mu.Lock()
		defer t.mu.Unlock()

		delete(term.viewers, watching)
		close(term.viewed)
		term.viewed = make(chan struct{})
	}()

	for {
		t.mu.Lock()
		output, err := term.next(watching)
		ended := term.done && watching.at == term.end
		wrote := term.wrote
		t.mu.Unlock()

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

	t.mu.Lock()
	defer t.mu.Unlock()

	return term.next(watching)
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

func (term *terminal) next(watching *viewer) (Output, error) {
	kept := term.log[max(0, len(term.log)-logLimit):]
	first, from := term.end-int64(len(kept)), watching.at

	output := Output{Epoch: term.Epoch}

	if watching.at < first || watching.at > term.end {
		if term.screen != nil {
			snapshot, err := term.screen.Snapshot()

			switch {
			case err == nil:
				output.Snapshot = base64.StdEncoding.EncodeToString(snapshot)
			case !term.done:
				return Output{}, errMidSequence
			}
		}

		at := term.end - int64(len(term.held))
		output.Reset, output.Offset, watching.at = true, at, at

		if watching.at != from {
			close(term.viewed)
			term.viewed = make(chan struct{})
		}

		return output, nil
	}

	chunk := kept[watching.at-first:]
	chunk = chunk[:min(len(chunk), eventLimit)]

	if !term.done || watching.at+int64(len(chunk)) < term.end {
		chunk = chunk[:len(chunk)-partial(chunk)]
	}

	watching.at += int64(len(chunk))
	output.Offset = watching.at
	output.Data = strings.ToValidUTF8(string(chunk), "\uFFFD")

	if watching.at != from {
		close(term.viewed)
		term.viewed = make(chan struct{})
	}

	return output, nil
}
