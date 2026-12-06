// Package terminals runs the owner's terminals: a shell or a command on a
// PTY, with what it prints kept as a log that clients read by offset.
//
// The server keeps no screen and parses no escape sequences. A client has an
// emulator and draws the bytes it is sent; the server keeps enough of them to
// draw a screen with scrollback, and numbers every byte, so a client that
// comes back asks only for what it missed.
//
// A terminal's process lives as long as the server: Close hangs every one
// up. Its record outlives it, so the next server lists what it lost.
package terminals

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"sync"
	"syscall"
	"time"

	"github.com/creack/pty"
	"golang.org/x/sys/unix"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store"
)

const (
	// settleFor is how long a terminal's input and output must be quiet
	// before busy is read again. A program takes the foreground around
	// activity, so an idle terminal costs nothing.
	settleFor = 100 * time.Millisecond

	// killAfter is how long a stopped process has to exit after SIGHUP.
	killAfter = 2 * time.Second

	// drainFor is how long the PTY is still read after the process exits.
	// A process it left behind may hold the PTY open, and would otherwise
	// hold the terminal open with it.
	drainFor = 250 * time.Millisecond
)

// Terminals is every terminal the server runs, exited ones included until
// they are removed.
type Terminals struct {
	store *store.Store

	mu        sync.Mutex
	terminals map[id.Terminal]*terminal

	// cursor counts the changes to the list, and woken closes at each one.
	cursor Cursor
	woken  chan struct{}

	// running counts the terminals whose PTY is still open.
	running sync.WaitGroup
}

// Terminal is one terminal as the list shows it. Command is empty for the
// user's login shell, and Exit is absent while the process runs.
type Terminal struct {
	ID        id.Terminal `json:"id"`
	Folder    string      `json:"folder"`
	Command   string      `json:"command,omitzero"`
	Chat      *id.Chat    `json:"chat,omitzero"`
	Columns   uint16      `json:"columns"`
	Rows      uint16      `json:"rows"`
	PID       int         `json:"pid"`
	Busy      bool        `json:"busy"`
	StartedAt int64       `json:"started_at"`
	Exit      *Exit       `json:"exit,omitzero"`
}

// Exit is how a terminal's process ended. Code is -1 when a signal ended it,
// and absent when the server went down while the process ran, so nothing saw
// it end.
type Exit struct {
	Code *int `json:"code,omitzero"`
}

// Cursor is a position in the changes to the list.
type Cursor = api.Cursor

// Listed brings a watcher of the list up to date through its cursor.
type Listed struct {
	api.Object

	Cursor   Cursor `json:"cursor"`
	Snapshot bool   `json:"snapshot,omitzero"`

	// Terminals are the terminals new or changed since the watcher's last
	// event, each whole, and Removed the ones removed since.
	Terminals []Terminal    `json:"terminals"`
	Removed   []id.Terminal `json:"removed"`
}

type listParams struct {
	api.Object

	Chat *id.Chat `json:"chat,omitzero"`
}

type watchParams struct {
	api.Object

	After *Cursor  `json:"after,omitzero"`
	Chat  *id.Chat `json:"chat,omitzero"`
}

type startParams struct {
	api.Object

	ID      id.Terminal `json:"id"`
	Folder  string      `json:"folder"`
	Command string      `json:"command,omitzero"`
	Chat    *id.Chat    `json:"chat,omitzero"`
	Columns uint16      `json:"columns"`
	Rows    uint16      `json:"rows"`
}

type writeParams struct {
	api.Object

	ID   id.Terminal `json:"id"`
	Data string      `json:"data"`
}

type resizeParams struct {
	api.Object

	ID      id.Terminal `json:"id"`
	Columns uint16      `json:"columns"`
	Rows    uint16      `json:"rows"`
}

type idParams struct {
	api.Object

	ID id.Terminal `json:"id"`
}

// written is what a change answers: the list's cursor after it.
type written struct {
	api.Object

	Cursor Cursor `json:"cursor"`
}

// follower is what one watcher of the list has been sent: the cursor it is
// at and the terminals it holds, nil before its first event.
type follower struct {
	seen Cursor
	held map[id.Terminal]bool
	chat *id.Chat
}

// New makes an empty list. Its cursor starts from the clock, so it is ahead
// of any cursor an earlier run of the server gave out.
func New(records *store.Store) *Terminals {
	return &Terminals{store: records, terminals: map[id.Terminal]*terminal{}, cursor: Cursor(time.Now().UnixNano()), woken: make(chan struct{})}
}

// Recover lists the terminals an earlier server recorded. One it was still
// running when it went down is lost: nothing saw its process end.
func (t *Terminals) Recover(ctx context.Context) error {
	var recorded []store.Terminal

	err := t.store.Write(ctx, func(tx *store.Tx) (err error) {
		recorded, err = store.RecoverTerminals(ctx, tx)

		return err
	})
	if err != nil {
		return err
	}

	t.mu.Lock()
	defer t.mu.Unlock()

	for _, record := range recorded {
		listed := Terminal{ID: record.ID, Folder: record.Folder, Command: record.Command, Chat: record.Chat, Columns: record.Columns, Rows: record.Rows, PID: record.PID, StartedAt: record.StartedAt, Exit: &Exit{Code: record.Code}}
		exited := make(chan struct{})
		close(exited)

		t.terminals[record.ID] = &terminal{Terminal: listed, exited: exited, changed: t.cursor, done: true, wrote: make(chan struct{}), viewers: map[*viewer]bool{}, viewed: make(chan struct{})}
	}

	return nil
}

// Close hangs up every terminal and waits until each has exited and its
// output has been read.
func (t *Terminals) Close() error {
	t.mu.Lock()

	for _, term := range t.terminals {
		term.hangUp()
	}

	t.mu.Unlock()

	t.running.Wait()

	return nil
}

func (t *Terminals) Methods() []api.Method {
	const changed = " The answer is the list's cursor after the change: a terminals.watch that has reached it has seen the change."

	return []api.Method{
		api.Define("terminals.list", "List the terminals once: the first event terminals.watch would send without after, as a plain result. With chat, only that chat's terminals.", t.list),
		api.Stream("terminals.watch", "Follow the list of terminals, or with chat only that chat's. The call stays open and sends an event whenever a terminal starts, is resized, becomes busy or idle, exits, or is removed. terminals are the terminals that are new or changed since your last event, each whole, and removed the IDs of the ones removed: replace the first by id and drop the second. A terminal has its folder, its command unless it runs the login shell, the chat it was started in if any, its size in columns and rows, the pid of its process and started_at in seconds since 1970. busy says a program other than the shell has the terminal's foreground, as when a command is running in it. exit is there once the process has ended, with its code, which is -1 when a signal ended it. An exit with no code says the server went down while the process ran, so nothing saw it end. An exited terminal stays listed until it is removed, across restarts of the server, with its output until the server that ran it stops. Without after, or when after isn't the latest cursor, the first event is everything and says snapshot: replace what you hold. Pass the last cursor you applied as after to pick up where you left off. Cancel the request to stop.", t.watch),
		api.Define("terminals.start", "Start a terminal of columns by rows in folder, an absolute path. Without command it runs the user's login shell; a command is run by /bin/sh -c and the terminal exits when it does. With chat, the terminal belongs to that chat, and terminals.watch with chat lists it; a chat that doesn't exist is not found. The environment is the server's, with TERM set to xterm-256color, COLORTERM to truecolor and TERM_PROGRAM to Nyte. The caller makes the ID, and a start with an ID that is already used changes nothing, so it is safe to send again."+changed, t.start),
		api.Stream("terminals.attach", "Follow a terminal's output. Offsets count every byte the terminal has printed since it started, and each event's offset is the one after its last byte: pass the last offset you applied as after to get only what follows it. The server keeps the last 2 MiB of output. Without after, or when after is no longer kept, the first event says reset: clear what you hold and draw data from the start; once output has been dropped, that start is the beginning of a line. data is text: output is cut only between whole characters, and bytes that aren't UTF-8 arrive as U+FFFD, while offsets count the bytes printed. An event carries at most 64 KiB. The call ends once the process has exited and all its output has been sent. While every attached call is more than 1 MiB behind, the program waits for them to read, so read promptly; a call that falls behind what is kept gets a reset.", t.attach),
		api.Define("terminals.read", "Read a terminal's output once: the first event terminals.attach would send for the same params, as a plain result. data is empty when nothing follows after.", t.read),
		api.Define("terminals.write", "Type into a terminal. data reaches the program as keys typed in the terminal would: a carriage return is Enter, and a control character such as U+0003 is Ctrl+C. A terminal that has exited is a conflict.", t.write),
		api.Define("terminals.resize", "Set a terminal's size in columns and rows. The program on it is told, as when a window is resized. A terminal that has exited is a conflict."+changed, t.resize),
		api.Define("terminals.stop", "End a terminal's process: its process group is sent SIGHUP, and SIGKILL 2 seconds later if it is still running. The call answers once the process has exited, and the terminal stays listed with its output until it is removed."+changed, t.stop),
		api.Define("terminals.remove", "Remove a terminal that has exited from the list, with its output. One that is still running is a conflict: stop it first."+changed, t.remove),
	}
}

func (t *Terminals) list(_ context.Context, _ api.Owner, p listParams) (Listed, error) {
	listed, _, _ := t.next(&follower{chat: p.Chat})

	return listed, nil
}

func (t *Terminals) watch(ctx context.Context, _ api.Owner, p watchParams, emit func(Listed) error) (api.None, error) {
	following := &follower{chat: p.Chat}

	if p.After != nil {
		following.seen = *p.After
	}

	for {
		listed, moved, wake := t.next(following)

		if moved {
			if err := emit(listed); err != nil {
				return api.None{}, err
			}
		}

		select {
		case <-wake:
		case <-ctx.Done():
			return api.None{}, ctx.Err()
		}
	}
}

// next works out what to tell a watcher about the list. moved is false when
// the watcher already has it. wake closes at the next change.
//
// The server keeps no older lists, so a watcher whose first cursor isn't
// the latest starts over with everything.
func (t *Terminals) next(following *follower) (listed Listed, moved bool, wake <-chan struct{}) {
	t.mu.Lock()
	defer t.mu.Unlock()

	listed = Listed{Cursor: t.cursor, Snapshot: following.held == nil && following.seen != t.cursor}
	held := make(map[id.Terminal]bool, len(t.terminals))

	for _, term := range t.terminals {
		if following.chat != nil && (term.Chat == nil || *term.Chat != *following.chat) {
			continue
		}

		held[term.ID] = true

		if listed.Snapshot || term.changed > following.seen {
			listed.Terminals = append(listed.Terminals, term.Terminal)
		}
	}

	for gone := range following.held {
		if !held[gone] {
			listed.Removed = append(listed.Removed, gone)
		}
	}

	slices.SortFunc(listed.Terminals, func(a, b Terminal) int { return a.ID.Compare(b.ID) })

	moved = listed.Snapshot || following.seen != t.cursor
	following.seen, following.held = t.cursor, held

	return listed, moved, t.woken
}

// advance moves the list's cursor on and wakes its watchers. The caller
// holds mu.
func (t *Terminals) advance() Cursor {
	t.cursor++

	close(t.woken)
	t.woken = make(chan struct{})

	return t.cursor
}

func (t *Terminals) start(ctx context.Context, _ api.Owner, p startParams) (written, error) {
	if !filepath.IsAbs(p.Folder) {
		return written{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("folder is %q; give an absolute path", p.Folder)}
	}

	if p.Chat != nil {
		err := t.store.Read(ctx, func(from *store.Snapshot) error {
			if _, found, err := store.GetChat(ctx, from, *p.Chat); err != nil || found {
				return err
			}

			return &api.Error{Code: api.CodeNotFound, Message: fmt.Sprintf("chat %s doesn't exist", *p.Chat)}
		})
		if err != nil {
			return written{}, err
		}
	}

	// The lock is held while the process starts, so a start sent twice at
	// once starts one.
	t.mu.Lock()
	defer t.mu.Unlock()

	if _, ok := t.terminals[p.ID]; ok {
		return written{Cursor: t.cursor}, nil
	}

	program, args := os.Getenv("SHELL"), []string{"-l"}
	if program == "" {
		program = "/bin/zsh"
	}

	if p.Command != "" {
		program, args = "/bin/sh", []string{"-c", p.Command}
	}

	// The terminal outlives the call that starts it.
	cmd := exec.CommandContext(context.WithoutCancel(ctx), program, args...) //nolint:gosec // Running the owner's shell and commands is what a terminal is for.
	cmd.Dir = p.Folder
	cmd.Env = append(os.Environ(), "TERM=xterm-256color", "COLORTERM=truecolor", "TERM_PROGRAM=Nyte")

	master, err := open(cmd, &pty.Winsize{Cols: p.Columns, Rows: p.Rows})
	if err != nil {
		return written{}, err
	}

	term := &terminal{
		ID: p.ID, Folder: p.Folder, Command: p.Command, Chat: p.Chat, Columns: p.Columns, Rows: p.Rows, PID: cmd.Process.Pid, StartedAt: time.Now().Unix(),
		cmd:     cmd,
		master:  master,
		exited:  make(chan struct{}),
		wrote:   make(chan struct{}),
		viewers: map[*viewer]bool{},
		viewed:  make(chan struct{}),
	}

	recorded := store.Terminal{ID: p.ID, Chat: p.Chat, Folder: p.Folder, Command: p.Command, Columns: p.Columns, Rows: p.Rows, PID: term.PID, StartedAt: term.StartedAt}

	if err := t.store.Write(context.WithoutCancel(ctx), func(tx *store.Tx) error { return store.InsertTerminal(ctx, tx, recorded) }); err != nil {
		_ = syscall.Kill(-term.PID, syscall.SIGKILL)
		_ = master.Close()

		t.running.Go(func() { _ = cmd.Wait() })

		return written{}, err
	}

	term.settle = time.AfterFunc(settleFor, func() { t.readBusy(term) })
	term.changed = t.advance()
	t.terminals[p.ID] = term

	t.running.Go(func() { t.run(term) })

	return written{Cursor: t.cursor}, nil
}

// open starts cmd in a session of its own on a new PTY of the given size,
// and returns the PTY's master side.
//
// The master is made non-blocking, which puts it in the runtime's poller:
// a blocking one can't be closed while a read waits on it, so a terminal
// couldn't be hung up, and a read on it can't be given a deadline.
func open(cmd *exec.Cmd, size *pty.Winsize) (*os.File, error) {
	ptmx, tty, err := pty.Open()
	if err != nil {
		return nil, err
	}

	defer func() { _ = tty.Close() }()

	fd, err := unix.FcntlInt(ptmx.Fd(), unix.F_DUPFD_CLOEXEC, 0)
	_ = ptmx.Close()

	if err != nil {
		return nil, err
	}

	if err := unix.SetNonblock(fd, true); err != nil {
		_ = unix.Close(fd)

		return nil, err
	}

	master := os.NewFile(uintptr(fd), "ptmx")

	if err := pty.Setsize(tty, size); err != nil {
		_ = master.Close()

		return nil, err
	}

	cmd.Stdin, cmd.Stdout, cmd.Stderr = tty, tty, tty
	cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true, Setctty: true}

	if err := cmd.Start(); err != nil {
		_ = master.Close()

		return nil, err
	}

	return master, nil
}

func (t *Terminals) write(_ context.Context, _ api.Owner, p writeParams) (api.None, error) {
	term, err := t.findRunning(p.ID)
	if err != nil {
		return api.None{}, err
	}

	if _, err := term.master.WriteString(p.Data); err != nil {
		return api.None{}, err
	}

	term.settle.Reset(settleFor)

	return api.None{}, nil
}

func (t *Terminals) resize(ctx context.Context, _ api.Owner, p resizeParams) (written, error) {
	term, err := t.findRunning(p.ID)
	if err != nil {
		return written{}, err
	}

	err = term.control(func(fd int) error {
		return unix.IoctlSetWinsize(fd, unix.TIOCSWINSZ, &unix.Winsize{Col: p.Columns, Row: p.Rows})
	})
	if err != nil {
		return written{}, err
	}

	t.mu.Lock()
	defer t.mu.Unlock()

	if err := t.store.Write(ctx, func(tx *store.Tx) error { return store.ResizeTerminal(ctx, tx, p.ID, p.Columns, p.Rows) }); err != nil {
		return written{}, err
	}

	term.Columns, term.Rows = p.Columns, p.Rows
	term.changed = t.advance()

	return written{Cursor: t.cursor}, nil
}

func (t *Terminals) stop(ctx context.Context, _ api.Owner, p idParams) (written, error) {
	term, err := t.find(p.ID)
	if err != nil {
		return written{}, err
	}

	term.hangUp()

	select {
	case <-term.exited:
	case <-ctx.Done():
		return written{}, ctx.Err()
	}

	t.mu.Lock()
	defer t.mu.Unlock()

	return written{Cursor: t.cursor}, nil
}

func (t *Terminals) remove(ctx context.Context, _ api.Owner, p idParams) (written, error) {
	t.mu.Lock()
	defer t.mu.Unlock()

	term, ok := t.terminals[p.ID]
	if !ok {
		return written{}, notFound(p.ID)
	}

	if term.Exit == nil {
		return written{}, &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("terminal %s is still running; stop it first", p.ID)}
	}

	if err := t.store.Write(ctx, func(tx *store.Tx) error { return store.DeleteTerminal(ctx, tx, p.ID) }); err != nil {
		return written{}, err
	}

	delete(t.terminals, p.ID)

	return written{Cursor: t.advance()}, nil
}

func (t *Terminals) find(termID id.Terminal) (*terminal, error) {
	t.mu.Lock()
	defer t.mu.Unlock()

	term, ok := t.terminals[termID]
	if !ok {
		return nil, notFound(termID)
	}

	return term, nil
}

func (t *Terminals) findRunning(termID id.Terminal) (*terminal, error) {
	t.mu.Lock()
	defer t.mu.Unlock()

	term, ok := t.terminals[termID]
	if !ok {
		return nil, notFound(termID)
	}

	if term.Exit != nil {
		return nil, &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("terminal %s has exited", termID)}
	}

	return term, nil
}

func notFound(termID id.Terminal) error {
	return &api.Error{Code: api.CodeNotFound, Message: fmt.Sprintf("terminal %s doesn't exist", termID)}
}

// readBusy asks the PTY which process group has its foreground, and records
// whether that is the shell's.
func (t *Terminals) readBusy(term *terminal) {
	var group int

	err := term.control(func(fd int) (err error) {
		group, err = unix.IoctlGetInt(fd, unix.TIOCGPGRP)

		return err
	})
	if err != nil {
		return
	}

	t.mu.Lock()
	defer t.mu.Unlock()

	// Once the process has exited no group has the foreground, which isn't
	// busy.
	busy := group != term.PID
	if term.Exit != nil || busy == term.Busy {
		return
	}

	term.Busy = busy
	term.changed = t.advance()
}
