// Package terminals runs the terminals of the owner's machine: a shell or a
// command on a pseudo-terminal, whose screen libghostty keeps. Clients start
// terminals, type into them, resize them and follow their output over the
// data lane or the control socket. A terminal outlives the clients that
// follow it. When the server starts, it lists the terminals a server before
// it left, and starts the programs that ran in them again in new shells:
// those that said how with OSC 7577, the Program Resume Protocol, and the
// agents whose arguments name their session. A program that says what it is
// doing with OSC 7501, the Program Status Protocol, shows in activity.watch.
// The broker runs background jobs as terminals.
package terminals

import (
	"cmp"
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"

	"github.com/creack/pty"
	"go.mitchellh.com/libghostty"
	"golang.org/x/sys/unix"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/abs"
	"github.com/interfaces-lab/nyte/server/internal/data"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/internal/machine"
	"github.com/interfaces-lab/nyte/server/internal/procinfo"
	"github.com/interfaces-lab/nyte/server/internal/tree"
	"github.com/interfaces-lab/nyte/server/modules/activity"
	"github.com/interfaces-lab/nyte/server/store"
)

const (
	// settleFor is how soon after a terminal prints or is typed into the
	// server looks at what runs in its foreground.
	settleFor = 100 * time.Millisecond

	continuationLimit = logLimit

	// followEvery is how often the server looks at what runs in a
	// terminal's foreground while nothing else makes it look.
	followEvery = time.Second

	// killAfter is how long a process has to exit after SIGHUP before it
	// gets SIGKILL.
	killAfter = 2 * time.Second

	// drainFor is how long the server keeps reading a terminal's output
	// after its process has exited.
	drainFor = 250 * time.Millisecond
)

// Terminals is the service that runs the terminals. It is safe for
// concurrent use.
type Terminals struct {
	store   *store.Store
	data    *data.Server
	log     *slog.Logger
	machine string
	unwatch func()

	// mutation keeps the changes that write to the store in order, so the
	// store and the list agree. Take it before mu, never while holding mu.
	mutation sync.Mutex
	// mu guards the list, the cursor and the listed fields of each
	// terminal.
	mu sync.Mutex
	// starting is the terminal terminals.start is recording, so a chat
	// deleted meanwhile is let go of there too.
	starting  *terminal
	terminals map[id.Terminal]*terminal

	// cursor marks the list's latest change, and woken closes on the next.
	cursor Cursor
	woken  chan struct{}

	// activity and server are what Alert set.
	activity *activity.Activity
	server   string

	// closing says the server is going down, so the commands that resume
	// its terminals' programs are kept for the next one.
	closing atomic.Bool

	// running counts the terminals whose processes Close waits for.
	running sync.WaitGroup
}

// Terminal is a terminal as terminals.watch lists it. The method's
// description says what each field means.
type Terminal struct {
	ID        id.Terminal `json:"id"`
	Folder    string      `json:"folder"`
	Command   string      `json:"command,omitzero"`
	Title     string      `json:"title,omitzero"`
	Chat      *id.Chat    `json:"chat,omitzero"`
	Resume    []string    `json:"resume,omitzero"`
	Epoch     int64       `json:"epoch,omitzero"`
	Columns   uint16      `json:"columns"`
	Rows      uint16      `json:"rows"`
	PID       int         `json:"pid"`
	Busy      bool        `json:"busy"`
	StartedAt int64       `json:"started_at"`
	Exit      *Exit       `json:"exit,omitzero"`
}

// Exit is how a terminal's process ended. Code is -1 when a signal ended
// it, and nil when nobody saw it end, as for a terminal a server before this
// one ran.
type Exit struct {
	Code *int `json:"code,omitzero"`
}

// Cursor marks a version of the list of terminals.
type Cursor = api.Cursor

// Listed is the list of terminals, as terminals.watch sends it.
type Listed struct {
	api.Object

	Cursor    Cursor     `json:"cursor"`
	Terminals []Terminal `json:"terminals"`
}

type listParams struct {
	api.Object

	Chat *id.Chat `json:"chat,omitzero"`
}

type startParams struct {
	api.Object

	ID      id.Terminal `json:"id"`
	Folder  abs.Path    `json:"folder"`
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

type renameParams struct {
	api.Object

	ID    id.Terminal `json:"id"`
	Title string      `json:"title"`
}

type idParams struct {
	api.Object

	ID id.Terminal `json:"id"`
}

type written struct {
	api.Object

	Cursor Cursor `json:"cursor"`
}

// New returns the service. It keeps the terminals in s, serves their lanes on
// data and logs to log, which may be nil. Before it serves, call
// [Terminals.Alert] to show what programs report, then [Terminals.Recover].
// Call [Terminals.Close] when it stops.
func New(s *store.Store, data *data.Server, log *slog.Logger) *Terminals {
	if log == nil {
		log = slog.New(slog.DiscardHandler)
	}

	t := &Terminals{store: s, data: data, log: log, machine: machine.Name(), terminals: map[id.Terminal]*terminal{}, cursor: Cursor(time.Now().UnixNano()), woken: make(chan struct{})}
	if s != nil {
		t.unwatch = s.OnDelete(t.releaseChats)
	}

	return t
}

// Recover lists the terminals a server before this one left. It ends what
// they left running, and starts each agent that was working in one again,
// resuming its session in a new shell.
func (t *Terminals) Recover(ctx context.Context) error {
	t.mutation.Lock()
	defer t.mutation.Unlock()

	var recorded []store.Terminal

	err := t.store.Write(ctx, func(tx *store.Tx) (err error) {
		recorded, err = store.RecoverTerminals(ctx, tx)

		return err
	})
	if err != nil {
		return err
	}

	var ending sync.WaitGroup

	for _, record := range recorded {
		if record.Code == nil {
			ending.Go(func() {
				if err := (tree.Tree{Tag: record.ID.String()}).End(killAfter); err != nil {
					t.log.Error("couldn't end what a lost terminal left running", "terminal", record.ID, "error", err)
				}
			})
		}
	}

	ending.Wait()

	for _, record := range recorded {
		listed := Terminal{ID: record.ID, Folder: record.Folder, Command: record.Command, Title: record.Title, Chat: record.Chat, Columns: record.Columns, Rows: record.Rows, PID: record.PID, StartedAt: record.StartedAt, Exit: &Exit{Code: record.Code}}

		if record.Code == nil && record.Resume != nil {
			err := t.relaunch(ctx, listed, *record.Resume)
			if err == nil {
				continue
			}

			t.log.Error("couldn't resume the agent in a lost terminal", "terminal", record.ID, "resume", record.Resume.Argv, "error", err)
		}

		if record.Resume != nil {
			listed.Resume = record.Resume.Argv
		}

		exited := make(chan struct{})
		close(exited)

		t.mu.Lock()
		t.terminals[record.ID] = &terminal{
			Terminal: listed,
			returned: exited,
			exited:   exited,
			changed:  t.cursor,
			ring:     newRingBuf(logLimit),
			done:     true,
			wrote:    make(chan struct{}),
			alerts:   newAlerts(),
		}
		t.mu.Unlock()
	}

	return nil
}

// Close hangs up every terminal and waits for their processes to exit. It
// always returns nil.
func (t *Terminals) Close() error {
	t.mutation.Lock()
	defer t.mutation.Unlock()

	if t.unwatch != nil {
		t.unwatch()
	}

	t.closing.Store(true)
	t.mu.Lock()

	for _, term := range t.terminals {
		term.hangUp()
	}

	t.mu.Unlock()

	t.running.Wait()

	return nil
}

// releaseChats lets go of chats, which the store deleted: their terminals
// run on, tied to no chat.
func (t *Terminals) releaseChats(chats []id.Chat) {
	t.mu.Lock()
	defer t.mu.Unlock()

	if term := t.starting; term != nil && term.Chat != nil && slices.Contains(chats, *term.Chat) {
		term.Chat = nil
	}

	var released []*terminal

	for _, term := range t.terminals {
		if term.Chat != nil && slices.Contains(chats, *term.Chat) {
			term.Chat = nil
			released = append(released, term)
		}
	}

	if len(released) == 0 {
		return
	}

	cursor := t.advance()
	for _, term := range released {
		term.changed = cursor
	}
}

// Methods returns the API methods the service serves.
func (t *Terminals) Methods() []api.Method {
	const changed = " The answer is the list's cursor after the change: a terminals.watch that has reached it has seen the change."

	return []api.Method{
		api.Stream("terminals.watch", "Follow the list of terminals, or with chat only that chat's. The call stays open and sends an event whenever a terminal starts, is renamed, is resized, becomes busy or idle, exits, or is removed. Every event, including the first, replaces the entire list sorted by ID. The cursor marks the latest change included. A terminal has its folder, its command unless it runs the login shell, the title terminals.rename gave it if any, the chat it was started in if any, its size in columns and rows, the pid of its process and started_at in seconds since 1970. busy says a command runs in the terminal: the command it was started with, until it exits, or a program other than the shell in its foreground, as when the owner runs one at the prompt. resume is how the program in it continues: the command a program reported with OSC 7577, the Program Resume Protocol, or else, for claude, codex or opencode in the foreground, the session their arguments name. When the server crashes or stops, the next one starts the terminal again in that program's folder: the user's login shell reads its startup files, runs resume with each argument as it was, and then stays. A program that reports with OSC 7501, the Program Status Protocol, shows in activity.watch as a record with the app terminal, tied to the terminal's chat: a program waiting on the owner is blocked there, and text the owner answers it with is typed into the terminal with Enter after it. epoch names the terminal's process, as terminals.read says. exit is there once the process has ended, with its code, which is -1 when a signal ended it. An exit with no code says the server went down while the process ran, so nothing saw it end. An exited terminal stays listed until it is removed, across restarts of the server, with its output until the server that ran it stops. Cancel the request to stop.", t.watch, api.Repeatable),
		api.Define("terminals.start", "Start a terminal of columns by rows in folder, an absolute path. Without command it runs the user's login shell. A command is run by /bin/sh -c, and the terminal exits when it does. With chat, the terminal belongs to that chat, and terminals.watch with chat lists it. A chat that doesn't exist is not found. The environment is the server's, with TERM set to xterm-256color, COLORTERM to truecolor, TERM_PROGRAM to Nyte and OSC7577_TOKEN to a token of this process's own, which a program proves it knows to report how to resume it. The caller makes the ID, and a start with an ID that is already used changes nothing, so it is safe to send again."+changed, t.start),
		api.Define("terminals.read", "Read up to 64 KiB of a terminal's output as text. Offsets count every byte the terminal's process has printed since it started, and epoch names that process: it changes when the server starts the terminal's agent again after a restart. Pass the offset of the last output you read as after, with the epoch it came from, to read what follows it. after without epoch is a bad request. Without after, or when after is from another epoch or older than the last 2 MiB the server keeps, the read starts at the oldest byte kept and says reset. offset is the one after the last byte read: read again from it for more. Output is cut only between whole characters, and bytes that aren't UTF-8 arrive as U+FFFD. terminals.connect follows the output as it comes, as raw bytes on /api/data.", t.read, api.Repeatable),
		api.Define("terminals.connect", connectDescription, t.connect),
		api.Define("terminals.write", "Type into a terminal. data reaches the program as keys typed in the terminal would: a carriage return is Enter, and a control character such as U+0003 is Ctrl+C. A terminal that has exited is a conflict.", t.write),
		api.Define("terminals.input", inputDescription, t.input),
		api.Define("terminals.rename", "Give a terminal a title, which clients show in place of the one its program sets. The title is one line, trimmed of spaces at either end. An empty title takes the title away. It lasts across terminals.rerun and restarts of the server, and works on a terminal that has exited."+changed, t.rename),
		api.Define("terminals.rerun", "Start a terminal that has exited again in place: the same ID, folder, command, chat and size, as a new process with a new epoch and an empty screen. One that is still running is a conflict."+changed, t.rerun),
		api.Define("terminals.stop", "End a terminal's process: its process group is sent SIGHUP, and SIGKILL 2 seconds later if it is still running. The call answers once the process has exited, and the terminal stays listed with its output until it is removed."+changed, t.stop),
		api.Define("terminals.remove", "Remove a terminal that has exited from the list, with its output. One that is still running is a conflict: stop it first."+changed, t.remove),
	}
}

func (t *Terminals) watch(ctx context.Context, _ api.Owner, p listParams, emit func(Listed) error) (api.None, error) {
	for {
		listed, wake := t.snapshot(p.Chat)
		if err := emit(listed); err != nil {
			return api.None{}, err
		}

		select {
		case <-wake:
		case <-ctx.Done():
			return api.None{}, ctx.Err()
		}
	}
}

// snapshot returns the list, or with chat only that chat's terminals, sorted
// by ID, and a channel that closes when the list next changes.
func (t *Terminals) snapshot(chat *id.Chat) (Listed, <-chan struct{}) {
	t.mu.Lock()
	listed := Listed{Cursor: t.cursor}
	wake := t.woken
	for _, term := range t.terminals {
		if chat == nil || term.Chat != nil && *term.Chat == *chat {
			listed.Terminals = append(listed.Terminals, term.Terminal)
		}
	}
	t.mu.Unlock()

	slices.SortFunc(listed.Terminals, func(a, b Terminal) int { return a.ID.Compare(b.ID) })
	return listed, wake
}

// advance moves the cursor on, wakes the watchers and returns the new
// cursor. The caller holds t.mu.
func (t *Terminals) advance() Cursor {
	t.cursor++

	close(t.woken)
	t.woken = make(chan struct{})

	return t.cursor
}

func (t *Terminals) start(ctx context.Context, _ api.Owner, p startParams) (written, error) {
	if err := requireSize(p.Columns, p.Rows); err != nil {
		return written{}, err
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

	t.mutation.Lock()
	defer t.mutation.Unlock()
	t.mu.Lock()
	if _, ok := t.terminals[p.ID]; ok {
		cursor := t.cursor
		t.mu.Unlock()
		return written{Cursor: cursor}, nil
	}
	t.mu.Unlock()

	program, args := loginShell(), []string{"-l"}
	if p.Command != "" {
		program, args = "/bin/sh", []string{"-c", p.Command}
	}

	term, err := launch(ctx, Terminal{ID: p.ID, Folder: string(p.Folder), Command: p.Command, Chat: p.Chat, Columns: p.Columns, Rows: p.Rows}, string(p.Folder), program, args)
	if err != nil {
		return written{}, err
	}

	recorded := store.Terminal{ID: p.ID, Chat: p.Chat, Folder: string(p.Folder), Command: p.Command, Columns: p.Columns, Rows: p.Rows, PID: term.PID, StartedAt: term.StartedAt}

	t.mu.Lock()
	t.starting = term
	t.mu.Unlock()
	err = t.store.Write(context.WithoutCancel(ctx), func(tx *store.Tx) error { return store.InsertTerminal(ctx, tx, recorded) })
	t.mu.Lock()
	defer t.mu.Unlock()
	t.starting = nil
	if err != nil {
		t.abandon(term)

		return written{}, err
	}

	t.listen(term)

	return written{Cursor: t.cursor}, nil
}

func loginShell() string {
	if shell := os.Getenv("SHELL"); shell != "" {
		return shell
	}

	return "/bin/zsh"
}

// newScreen makes the emulator that follows a terminal's output and draws the screen a reset
// sends. It clusters graphemes, as the clients' emulators do, so a screen restored from its
// snapshot lays out an emoji with a modifier as the bytes draw it there.
func newScreen(columns, rows uint16) (*libghostty.Terminal, error) {
	return libghostty.NewTerminal(
		libghostty.WithSize(columns, rows),
		libghostty.WithMaxScrollbackBytes(logLimit),
		libghostty.WithContinuationMaxBytes(continuationLimit),
		libghostty.WithModeDefault(libghostty.ModeGraphemeCluster, true),
	)
}

// launch starts program with args on a new pseudo-terminal in dir, for the
// terminal listed describes. It gives the process a new epoch, its own
// Program Resume token, and an emulator to follow its output. The terminal
// isn't listed until [Terminals.listen].
func launch(ctx context.Context, listed Terminal, dir, program string, args []string) (*terminal, error) {
	cmd := exec.CommandContext(context.WithoutCancel(ctx), program, args...) //nolint:gosec // Running the owner's shell and commands is what a terminal is for.
	cmd.Dir = dir
	now := time.Now()
	// Epochs travel through JavaScript numbers on the way back to attach.
	listed.StartedAt, listed.Epoch = now.Unix(), now.UnixMicro()
	started := tree.Tree{Tag: listed.ID.String() + "/" + strconv.FormatInt(listed.Epoch, 10)}
	// Each process gets a token of its own. The server dropped the one it
	// was started with. A server running as root takes no reports.
	token := ""
	if os.Geteuid() != 0 {
		token = rand.Text()
	}

	cmd.Env = append(os.Environ(), "TERM=xterm-256color", "COLORTERM=truecolor", "TERM_PROGRAM=Nyte", started.Env())
	if token != "" {
		cmd.Env = append(cmd.Env, TokenVariable+"="+token)
	}

	screen, err := newScreen(listed.Columns, listed.Rows)
	if err != nil {
		return nil, err
	}

	master, err := open(cmd, &pty.Winsize{Cols: listed.Columns, Rows: listed.Rows})
	if err != nil {
		screen.Close()

		return nil, err
	}

	listed.PID, listed.Exit, listed.Busy = cmd.Process.Pid, nil, listed.Command != ""
	started.Session = cmd.Process.Pid

	return &terminal{
		Terminal: listed,
		cmd:      cmd,
		master:   master,
		launch:   started,
		ring:     newRingBuf(logLimit),
		screen:   screen,
		returned: make(chan struct{}),
		exited:   make(chan struct{}),
		wrote:    make(chan struct{}),
		base:     size{columns: listed.Columns, rows: listed.Rows},
		token:    token,
		alerts:   newAlerts(),
	}, nil
}

// abandon kills a terminal launch started that couldn't be recorded, and
// frees what it holds.
func (t *Terminals) abandon(term *terminal) {
	_ = syscall.Kill(-term.PID, syscall.SIGKILL)
	_ = term.master.Close()
	term.mu.Lock()
	term.closeResources()
	term.mu.Unlock()

	t.running.Go(func() { _ = term.cmd.Wait() })
}

// listen lists term and starts following its output and its process. The
// caller holds t.mu.
func (t *Terminals) listen(term *terminal) {
	term.settleArmed.Store(true)
	term.settle = time.AfterFunc(settleFor, func() {
		term.settleArmed.Store(false)
		t.readBusy(term, true)
	})
	term.changed = t.advance()
	t.terminals[term.ID] = term

	t.running.Go(func() { t.run(term) })
}

// open starts cmd in a new session on a new pseudo-terminal of size, and
// returns the terminal's master side, which doesn't block on reads.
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

	term.armSettle()

	if typed(p.Data) {
		t.changeStatus(term, (*statusSet).seen)
	}

	return api.None{}, nil
}

type size struct {
	columns, rows uint16
}

// setSize resizes term's pseudo-terminal and screen, records the size, and
// marks where in the output the change fell. The caller holds t.mutation.
func (t *Terminals) setSize(ctx context.Context, term *terminal, columns, rows uint16) (written, error) {
	err := term.control(func(fd int) error {
		return unix.IoctlSetWinsize(fd, unix.TIOCSWINSZ, &unix.Winsize{Col: columns, Row: rows})
	})
	if err != nil {
		return written{}, err
	}

	if err := t.store.Write(ctx, func(tx *store.Tx) error { return store.ResizeTerminal(ctx, tx, term.ID, columns, rows) }); err != nil {
		return written{}, err
	}

	t.mu.Lock()
	defer t.mu.Unlock()
	term.mu.Lock()
	if term.screen != nil {
		if err := term.screen.Resize(columns, rows, 0, 0); err != nil {
			term.mu.Unlock()
			return written{}, err
		}
	}
	term.Columns, term.Rows = columns, rows
	term.resized = term.end
	term.wake()
	term.mu.Unlock()
	term.changed = t.advance()

	return written{Cursor: t.cursor}, nil
}

func (t *Terminals) rename(ctx context.Context, _ api.Owner, p renameParams) (written, error) {
	title := strings.TrimSpace(p.Title)
	if strings.ContainsAny(title, "\r\n") {
		return written{}, &api.Error{Code: api.CodeBadRequest, Message: "a terminal's title is one line"}
	}

	t.mutation.Lock()
	defer t.mutation.Unlock()

	term, err := t.find(p.ID)
	if err != nil {
		return written{}, err
	}

	if err := t.store.Write(ctx, func(tx *store.Tx) error { return store.RenameTerminal(ctx, tx, p.ID, title) }); err != nil {
		return written{}, err
	}

	t.mu.Lock()
	defer t.mu.Unlock()

	term.Title = title
	term.changed = t.advance()

	return written{Cursor: t.cursor}, nil
}

func (t *Terminals) rerun(ctx context.Context, _ api.Owner, p idParams) (written, error) {
	t.mutation.Lock()
	defer t.mutation.Unlock()

	t.mu.Lock()
	old, ok := t.terminals[p.ID]
	var listed Terminal
	if ok {
		listed = old.Terminal
	}
	t.mu.Unlock()

	switch {
	case !ok:
		return written{}, notFound(p.ID)
	case listed.Exit == nil:
		return written{}, &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("terminal %s is still running", p.ID)}
	}

	program, args := loginShell(), []string{"-l"}
	if listed.Command != "" {
		program, args = "/bin/sh", []string{"-c", listed.Command}
	}

	term, err := launch(ctx, Terminal{ID: listed.ID, Folder: listed.Folder, Command: listed.Command, Title: listed.Title, Chat: listed.Chat, Columns: listed.Columns, Rows: listed.Rows}, listed.Folder, program, args)
	if err != nil {
		return written{}, err
	}

	recorded := store.Terminal{ID: term.ID, Chat: term.Chat, Folder: term.Folder, Command: term.Command, Title: term.Title, Columns: term.Columns, Rows: term.Rows, PID: term.PID, StartedAt: term.StartedAt}

	err = t.store.Write(context.WithoutCancel(ctx), func(tx *store.Tx) error {
		if removed := store.DeleteTerminal(ctx, tx, term.ID); removed != nil {
			return removed
		}

		return store.InsertTerminal(ctx, tx, recorded)
	})
	if err != nil {
		t.abandon(term)

		return written{}, err
	}

	old.mu.Lock()
	term.claims, term.base, term.status, term.alerts = old.claims, old.base, old.status, old.alerts
	old.closeResources()
	old.mu.Unlock()

	t.mu.Lock()
	defer t.mu.Unlock()

	t.listen(term)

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
	t.mutation.Lock()
	defer t.mutation.Unlock()

	t.mu.Lock()
	term, ok := t.terminals[p.ID]
	exited := ok && term.Exit != nil
	t.mu.Unlock()
	if !ok {
		return written{}, notFound(p.ID)
	}
	if !exited {
		return written{}, &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("terminal %s is still running; stop it first", p.ID)}
	}

	if err := t.store.Write(ctx, func(tx *store.Tx) error { return store.RemoveTerminal(ctx, tx, p.ID) }); err != nil {
		return written{}, err
	}

	term.mu.Lock()
	term.closeResources()
	term.mu.Unlock()
	t.changeStatus(term, func(s *statusSet) { s.keep(func(statusRecord) bool { return false }) })

	t.mu.Lock()
	defer t.mu.Unlock()

	delete(t.terminals, p.ID)

	return written{Cursor: t.advance()}, nil
}

// Start starts a terminal as terminals.start does: listed's ID, folder,
// command, chat and size.
func (t *Terminals) Start(ctx context.Context, listed Terminal) error {
	_, err := t.start(ctx, api.Owner{}, startParams{ID: listed.ID, Folder: abs.Path(listed.Folder), Command: listed.Command, Chat: listed.Chat, Columns: listed.Columns, Rows: listed.Rows})

	return err
}

// Exited returns two channels for the terminal: returned closes when its
// process exits, and exited once the server has ended what the process left
// running and recorded how it ended.
func (t *Terminals) Exited(termID id.Terminal) (returned, exited <-chan struct{}, err error) {
	term, err := t.find(termID)
	if err != nil {
		return nil, nil, err
	}

	return term.returned, term.exited, nil
}

// Text returns the terminal's screen and scrollback as plain text, and how it
// ended, or nil while it runs.
func (t *Terminals) Text(termID id.Terminal) (string, *Exit, error) {
	term, err := t.find(termID)
	if err != nil {
		return "", nil, err
	}

	term.mu.Lock()
	ex := term.Exit
	if term.screen == nil {
		term.mu.Unlock()
		return "", ex, nil
	}

	plain, err := libghostty.NewFormatter(term.screen, libghostty.WithFormatterFormat(libghostty.FormatterFormatPlain), libghostty.WithFormatterUnwrap(true), libghostty.WithFormatterTrim(true))
	if err != nil {
		term.mu.Unlock()
		return "", nil, err
	}

	text, err := plain.FormatString()
	plain.Close()
	term.mu.Unlock()

	return text, ex, err
}

// Stop ends the terminal's process as terminals.stop does, and returns once
// it has exited.
func (t *Terminals) Stop(ctx context.Context, termID id.Terminal) error {
	_, err := t.stop(ctx, api.Owner{}, idParams{ID: termID})

	return err
}

// BusyTerminal is a terminal a command runs in, as [Terminals.Busy] lists it.
type BusyTerminal struct {
	ID id.Terminal

	// Chat is the chat the terminal was started in, or nil.
	Chat *id.Chat

	// Name is what the owner knows the terminal by: the title
	// terminals.rename gave it, else the command it was started with, else
	// the command line of the program in its foreground, such as pnpm dev.
	Name string

	// Resumes says the next server starts the terminal's program again, as
	// terminals.watch's resume says.
	Resumes bool
}

// interpreters are the programs whose first argument, the script they run,
// names the program in a terminal better than they do.
var interpreters = []string{"node", "bun", "deno", "python", "python3", "ruby", "perl", "sh", "bash", "zsh"}

// Busy looks at what runs in each terminal and lists those a command runs in
// now, sorted by ID.
func (t *Terminals) Busy() []BusyTerminal {
	t.mu.Lock()
	var open []*terminal
	for _, term := range t.terminals {
		if term.Exit == nil {
			open = append(open, term)
		}
	}
	t.mu.Unlock()

	for _, term := range open {
		t.readBusy(term, false)
	}

	t.mu.Lock()
	var running []*terminal
	var busy []BusyTerminal

	for _, term := range t.terminals {
		if term.Busy && term.Exit == nil {
			running = append(running, term)
			busy = append(busy, BusyTerminal{ID: term.ID, Chat: term.Chat, Name: cmp.Or(term.Title, term.Command), Resumes: term.Resume != nil})
		}
	}
	t.mu.Unlock()

	for i, term := range running {
		if busy[i].Name != "" {
			continue
		}

		group, err := foreground(term)
		if err != nil {
			continue
		}

		argv, err := procinfo.Argv(group)
		if len(argv) > 1 && slices.Contains(interpreters, filepath.Base(argv[0])) && !strings.HasPrefix(argv[1], "-") {
			argv = argv[1:]
		}

		if err == nil && len(argv) > 0 {
			busy[i].Name = strings.Join(append([]string{filepath.Base(argv[0])}, argv[1:]...), " ")
		}
	}

	slices.SortFunc(busy, func(a, b BusyTerminal) int { return a.ID.Compare(b.ID) })

	return busy
}

// find returns the terminal with termID, or a not_found error.
func (t *Terminals) find(termID id.Terminal) (*terminal, error) {
	t.mu.Lock()
	defer t.mu.Unlock()

	term, ok := t.terminals[termID]
	if !ok {
		return nil, notFound(termID)
	}

	return term, nil
}

// findRunning returns the terminal with termID, or a not_found error, or a
// conflict when it has exited.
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

func requireSize(columns, rows uint16) error {
	if columns == 0 || rows == 0 {
		return &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("a terminal of %d columns by %d rows has no room; give at least one of each", columns, rows)}
	}

	return nil
}

func notFound(termID id.Terminal) error {
	return &api.Error{Code: api.CodeNotFound, Message: fmt.Sprintf("terminal %s doesn't exist", termID)}
}

// readBusy looks at the process group in term's foreground, and records
// whether a command runs and how to resume it. settled says the look comes
// after output or input rather than on the regular tick, so the command's
// arguments are read again even when the group hasn't changed.
func (t *Terminals) readBusy(term *terminal, settled bool) {
	group, err := foreground(term)
	if err != nil {
		return
	}

	term.mu.Lock()
	sameGroup := group == term.lastGroup
	term.lastGroup = group
	exited := term.Exit != nil
	term.mu.Unlock()
	if exited {
		return
	}

	// A command the terminal was started with keeps it busy until it exits,
	// though sh runs it as itself, as for exec, and leaves no other group.
	busy := term.Command != "" || group != term.PID

	t.mu.Lock()
	wasBusy, reported, guess := term.Busy, len(term.owners) > 0, term.guess
	t.mu.Unlock()

	t.changeStatus(term, func(s *statusSet) { s.front(group, term.PID) })

	// Read the foreground program's arguments only when they can matter.
	// An idle login shell at its prompt has none worth reading, and a
	// program that reported how to resume it needs no guess. On the regular
	// tick, a group that hasn't changed keeps its guess.
	switch {
	case reported || !busy && term.Command == "":
		guess = nil
	case !sameGroup || settled || busy != wasBusy:
		guess = resumeOf(group)
	}

	t.settle(term, &busy, guess)
}

// settle records whether term is busy, unless busy is nil, and the command
// that resumes its program: the one a process in it reported, else guess.
func (t *Terminals) settle(term *terminal, busy *bool, guess *store.Resume) {
	t.mu.Lock()
	term.guess = guess
	if busy == nil {
		busy = &term.Busy
	}
	now := *busy
	resume := term.resume()
	moved := resume == nil && term.Resume != nil || resume != nil && (!slices.Equal(resume.Argv, term.Resume) || resume.Dir != term.resumeDir)
	if term.Exit != nil || t.closing.Load() || (now == term.Busy && !moved) {
		t.mu.Unlock()
		return
	}
	if !moved {
		term.Busy = now
		term.changed = t.advance()
		t.mu.Unlock()
		return
	}
	t.mu.Unlock()

	t.mutation.Lock()
	defer t.mutation.Unlock()

	// Read it again under mutation, so the last to write writes the latest.
	t.mu.Lock()
	resume = term.resume()
	t.mu.Unlock()

	ctx := context.Background()
	if err := t.store.Write(ctx, func(tx *store.Tx) error { return store.SetTerminalResume(ctx, tx, term.ID, resume) }); err != nil {
		t.log.Error("couldn't record how to resume a terminal's program", "terminal", term.ID, "error", err)
		return
	}

	t.mu.Lock()
	defer t.mu.Unlock()
	if term.Exit != nil {
		return
	}
	term.Busy, term.Resume, term.resumeDir = now, nil, ""
	if resume != nil {
		term.Resume, term.resumeDir = resume.Argv, resume.Dir
	}
	term.changed = t.advance()
}

// relaunch starts a terminal a server before this one lost again, as a new
// login shell in resume's folder that runs resume first and then stays.
func (t *Terminals) relaunch(ctx context.Context, listed Terminal, resume store.Resume) error {
	listed.Command, listed.Resume = "", resume.Argv

	// The shell's startup files run first, as they would before the owner
	// typed the command, and the server's executable then becomes the
	// command, so no argument ever passes through the shell's parser.
	self, err := procinfo.Executable()
	if err != nil {
		return err
	}

	file, err := os.CreateTemp("", "nyte-resume-")
	if err != nil {
		return err
	}

	saved := file.Name()
	_, err = file.WriteString(strings.Join(resume.Argv, "\x00"))
	if err = errors.Join(err, file.Close()); err != nil {
		_ = os.Remove(saved)

		return err
	}

	shell := loginShell()
	then := commandLine([]string{self, ResumeArg, saved}) + "; exec " + commandLine([]string{shell}) + " -l"

	term, err := launch(ctx, listed, resume.Dir, shell, []string{"-l", "-i", "-c", then})
	if err != nil {
		_ = os.Remove(saved)

		return err
	}

	term.resumeDir = resume.Dir

	if err = t.store.Write(ctx, func(tx *store.Tx) error { return store.RelaunchTerminal(ctx, tx, term.ID, term.PID, term.StartedAt) }); err != nil {
		t.abandon(term)

		return err
	}

	t.mu.Lock()
	t.listen(term)
	t.mu.Unlock()

	return nil
}

// resumeOf guesses, from the arguments of the process that leads group, the
// command that resumes it in its folder. It returns nil when there is none.
func resumeOf(group int) *store.Resume {
	argv, err := procinfo.Argv(group)
	if err != nil {
		return nil
	}

	command := resumable(argv)
	if command == nil {
		return nil
	}

	dir, err := procinfo.Dir(group)
	if err != nil {
		return nil
	}

	return &store.Resume{Argv: command, Dir: dir}
}
