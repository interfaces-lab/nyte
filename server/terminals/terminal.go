package terminals

import (
	"bytes"
	"context"
	"os"
	"os/exec"
	"strings"
	"syscall"
	"time"
	"unicode/utf8"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store"
)

const (
	// logLimit is how much of a terminal's output is kept: a screen with
	// plenty of scrollback, for every terminal at once.
	logLimit = 2 << 20

	// eventLimit is the most output one event carries, so a viewer far
	// behind catches up in frames that leave room for the other calls on
	// its connection.
	eventLimit = 64 << 10
)

// terminal is one PTY and the process on it. The fields of Terminal that
// can change, and everything below changed, are guarded by Terminals.mu.
type terminal struct {
	Terminal

	cmd    *exec.Cmd
	master *os.File

	// exited closes once the process has exited and Exit is set.
	exited chan struct{}

	// settle reads busy again once the terminal has been quiet for
	// settleFor.
	settle *time.Timer

	// changed is the list's cursor at the terminal's last change.
	changed Cursor

	// log ends with the output kept, and end is the offset after its last
	// byte. done says the PTY has been read to its end, so nothing more is
	// coming. wrote closes when any of them changes.
	log   []byte
	end   int64
	done  bool
	wrote chan struct{}

	// viewers are the attached calls, and viewed closes when one of them
	// moves on or leaves.
	viewers map[*viewer]bool
	viewed  chan struct{}
}

// viewer is one reader of a terminal's output: the offset it has been sent
// up to. -1 is before the first byte, so it gets a reset.
type viewer struct {
	at int64
}

type outputParams struct {
	api.Object

	ID    id.Terminal `json:"id"`
	After *int64      `json:"after,omitzero"`
}

// Output is a piece of a terminal's output. Offset is the offset after its
// last byte. Reset says it doesn't follow what the viewer was sent before,
// which the viewer drops.
type Output struct {
	api.Object

	Offset int64  `json:"offset"`
	Data   string `json:"data"`
	Reset  bool   `json:"reset,omitzero"`
}

// run reads the PTY into the log until it ends, then closes it once the
// process has exited.
func (t *Terminals) run(term *terminal) {
	go t.wait(term)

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
	term.wake()
}

// wait records how the process exited, and gives what it printed drainFor
// to be read.
func (t *Terminals) wait(term *terminal) {
	// Wait's error is the exit status, which ProcessState has.
	_ = term.cmd.Wait()
	_ = term.master.SetReadDeadline(time.Now().Add(drainFor))

	code := term.cmd.ProcessState.ExitCode()

	t.mu.Lock()
	term.Exit = &Exit{Code: &code}
	term.Busy = false
	term.changed = t.advance()
	t.mu.Unlock()

	_ = t.store.Write(context.Background(), func(tx *store.Tx) error { return store.ExitTerminal(context.Background(), tx, term.ID, code) })

	close(term.exited)
}

// pace holds the reader while viewers are attached and every one of them is
// more than half the log behind, so a flood goes at the pace of the fastest
// viewer. With nobody attached it never waits: a build isn't held up
// because nobody is looking. Once the process has exited, what it left is
// read at once.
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

// record adds output to the log. The caller holds mu.
func (term *terminal) record(output []byte) {
	term.log = append(term.log, output...)
	term.end += int64(len(output))

	// The log grows to twice what it keeps before it drops the oldest, so
	// what it keeps is moved once per logLimit printed, not on every read.
	if len(term.log) > 2*logLimit {
		term.log = term.log[:copy(term.log, term.log[len(term.log)-logLimit:])]
	}

	term.wake()
	term.settle.Reset(settleFor)
}

// wake tells the viewers the log has changed. The caller holds mu.
func (term *terminal) wake() {
	close(term.wrote)
	term.wrote = make(chan struct{})
}

// hangUp sends SIGHUP to the terminal's process group, and SIGKILL
// killAfter later if the process is still running.
func (term *terminal) hangUp() {
	// Once the process has been waited for, its number may belong to
	// another process group.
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

// control runs f on the master's descriptor. Fd would take the master out
// of the runtime's poller.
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

	watching := &viewer{at: -1}
	if p.After != nil {
		watching.at = *p.After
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
		output := term.next(watching)
		ended := term.done && watching.at == term.end
		wrote := term.wrote
		t.mu.Unlock()

		if output.Data != "" || output.Reset {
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

	watching := &viewer{at: -1}
	if p.After != nil {
		watching.at = *p.After
	}

	t.mu.Lock()
	defer t.mu.Unlock()

	return term.next(watching), nil
}

// next takes a viewer's next event from the log and moves the viewer on:
// what follows its offset, or everything kept, with reset, when the log
// doesn't hold that offset. The caller holds mu.
func (term *terminal) next(watching *viewer) Output {
	kept := term.log[max(0, len(term.log)-logLimit):]
	first, from := term.end-int64(len(kept)), watching.at

	var output Output

	if watching.at < first || watching.at > term.end {
		output.Reset, watching.at = true, first

		// Once output has been dropped, the log may start inside an escape
		// sequence, and a line is the first place known to be outside one.
		if line := bytes.IndexByte(kept, '\n'); first > 0 && line >= 0 {
			watching.at = first + int64(line) + 1
		}
	}

	chunk := kept[watching.at-first:]
	chunk = chunk[:min(len(chunk), eventLimit)]

	// A character whose first bytes end the chunk waits for the rest of it,
	// unless no more is coming.
	if !term.done || watching.at+int64(len(chunk)) < term.end {
		for i := len(chunk) - 1; i >= 0 && i > len(chunk)-utf8.UTFMax; i-- {
			if utf8.RuneStart(chunk[i]) {
				if !utf8.FullRune(chunk[i:]) {
					chunk = chunk[:i]
				}

				break
			}
		}
	}

	watching.at += int64(len(chunk))
	output.Offset = watching.at
	output.Data = strings.ToValidUTF8(string(chunk), "\uFFFD")

	if watching.at != from {
		close(term.viewed)
		term.viewed = make(chan struct{})
	}

	return output
}
