package terminals

import (
	"context"
	"fmt"
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"sync"
	"syscall"
	"time"

	"github.com/creack/pty"
	"go.mitchellh.com/libghostty"
	"golang.org/x/sys/unix"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/procinfo"
	"github.com/interfaces-lab/nyte/server/store"
	"github.com/interfaces-lab/nyte/server/tree"
)

const (
	settleFor = 100 * time.Millisecond

	continuationLimit = logLimit

	followEvery = time.Second

	killAfter = 2 * time.Second

	drainFor = 250 * time.Millisecond
)

type Terminals struct {
	store   *store.Store
	log     *slog.Logger
	unwatch func()

	mu        sync.Mutex
	terminals map[id.Terminal]*terminal

	cursor Cursor
	woken  chan struct{}

	running sync.WaitGroup
}

type Terminal struct {
	ID        id.Terminal `json:"id"`
	Folder    string      `json:"folder"`
	Command   string      `json:"command,omitzero"`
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

type Exit struct {
	Code *int `json:"code,omitzero"`
}

type Cursor = api.Cursor

type Listed struct {
	api.Object

	Cursor   Cursor `json:"cursor"`
	Snapshot bool   `json:"snapshot,omitzero"`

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

type written struct {
	api.Object

	Cursor Cursor `json:"cursor"`
}

type follower struct {
	seen Cursor
	held map[id.Terminal]bool
	chat *id.Chat
}

func New(records *store.Store, log *slog.Logger) *Terminals {
	if log == nil {
		log = slog.New(slog.DiscardHandler)
	}

	t := &Terminals{store: records, log: log, terminals: map[id.Terminal]*terminal{}, cursor: Cursor(time.Now().UnixNano()), woken: make(chan struct{})}
	if records != nil {
		t.unwatch = records.OnDelete(t.releaseChats)
	}

	return t
}

func (t *Terminals) Recover(ctx context.Context) error {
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

	t.mu.Lock()
	defer t.mu.Unlock()

	for _, record := range recorded {
		listed := Terminal{ID: record.ID, Folder: record.Folder, Command: record.Command, Chat: record.Chat, Columns: record.Columns, Rows: record.Rows, PID: record.PID, StartedAt: record.StartedAt, Exit: &Exit{Code: record.Code}}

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

		t.terminals[record.ID] = &terminal{Terminal: listed, returned: exited, exited: exited, changed: t.cursor, done: true, wrote: make(chan struct{}), viewers: map[*viewer]bool{}, viewed: make(chan struct{})}
	}

	return nil
}

func (t *Terminals) Close() error {
	if t.unwatch != nil {
		t.unwatch()
	}

	t.mu.Lock()

	for _, term := range t.terminals {
		term.hangUp()
	}

	t.mu.Unlock()

	t.running.Wait()

	return nil
}

func (t *Terminals) releaseChats(chats []id.Chat) {
	t.mu.Lock()
	defer t.mu.Unlock()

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

func (t *Terminals) Methods() []api.Method {
	const changed = " The answer is the list's cursor after the change: a terminals.watch that has reached it has seen the change."

	return []api.Method{
		api.Define("terminals.list", "List the terminals once: the first event terminals.watch would send without after, as a plain result. With chat, only that chat's terminals.", t.list, api.Repeatable),
		api.Stream("terminals.watch", "Follow the list of terminals, or with chat only that chat's. The call stays open and sends an event whenever a terminal starts, is resized, becomes busy or idle, exits, or is removed. terminals are the terminals that are new or changed since your last event, each whole, and removed the IDs of the ones removed: replace the first by id and drop the second. A terminal has its folder, its command unless it runs the login shell, the chat it was started in if any, its size in columns and rows, the pid of its process and started_at in seconds since 1970. busy says a program other than the shell has the terminal's foreground, as when a command is running in it. resume is how the agent in its foreground continues its session, when it is claude, codex or opencode and its arguments name the session: after a crash the server starts the terminal again in that agent's folder, running resume and then the user's shell. epoch names the terminal's process, as terminals.attach says. exit is there once the process has ended, with its code, which is -1 when a signal ended it. An exit with no code says the server went down while the process ran, so nothing saw it end. An exited terminal stays listed until it is removed, across restarts of the server, with its output until the server that ran it stops. Without after, or when after isn't the latest cursor, the first event is everything and says snapshot: replace what you hold. Pass the last cursor you applied as after to pick up where you left off. Cancel the request to stop.", t.watch, api.Repeatable),
		api.Define("terminals.start", "Start a terminal of columns by rows in folder, an absolute path. Without command it runs the user's login shell; a command is run by /bin/sh -c and the terminal exits when it does. With chat, the terminal belongs to that chat, and terminals.watch with chat lists it; a chat that doesn't exist is not found. The environment is the server's, with TERM set to xterm-256color, COLORTERM to truecolor and TERM_PROGRAM to Nyte. The caller makes the ID, and a start with an ID that is already used changes nothing, so it is safe to send again."+changed, t.start),
		api.Stream("terminals.attach", "Follow a terminal's output. Offsets count every byte the terminal's process has printed since it started, and each event's offset is the one after its last byte; epoch names that process, and changes when the server starts the terminal's agent again after a restart. Pass the last offset you applied as after, with the epoch of the event it came from, to get only what follows it; after without epoch is a bad request, and an epoch that isn't the terminal's now is taken as no after. The server keeps the last 2 MiB of output. Without after, or when after is no longer kept, the first event says reset and has no data; its offset can be a few bytes short of what was printed when output ends inside a character: drop what you hold, decode snapshot, the terminal's screen and scrollback as a libghostty snapshot (GHOSTSNP) in base64, into a new emulator, and apply data from its offset on. A terminal an earlier server ran has no snapshot. after 0 replays the output from its first byte while the server keeps it. While output stops inside an escape sequence longer than 2 MiB, the screen can't be sent: attach waits for the sequence to end, and read answers conflict. data is text: output is cut only between whole characters, and bytes that aren't UTF-8 arrive as U+FFFD, while offsets count the bytes printed. An event carries at most 64 KiB. The call ends once the process has exited and all its output has been sent. While every attached call is more than 1 MiB behind, the program waits for them to read, so read promptly; a call that falls behind what is kept gets a reset.", t.attach),
		api.Define("terminals.read", "Read a terminal's output once: the first event terminals.attach would send for the same params, as a plain result. data is empty when nothing follows after.", t.read, api.Repeatable),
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

	t.mu.Lock()
	defer t.mu.Unlock()

	if _, ok := t.terminals[p.ID]; ok {
		return written{Cursor: t.cursor}, nil
	}

	program, args := loginShell(), []string{"-l"}
	if p.Command != "" {
		program, args = "/bin/sh", []string{"-c", p.Command}
	}

	term, err := launch(ctx, Terminal{ID: p.ID, Folder: p.Folder, Command: p.Command, Chat: p.Chat, Columns: p.Columns, Rows: p.Rows}, p.Folder, program, args)
	if err != nil {
		return written{}, err
	}

	recorded := store.Terminal{ID: p.ID, Chat: p.Chat, Folder: p.Folder, Command: p.Command, Columns: p.Columns, Rows: p.Rows, PID: term.PID, StartedAt: term.StartedAt}

	if err := t.store.Write(context.WithoutCancel(ctx), func(tx *store.Tx) error { return store.InsertTerminal(ctx, tx, recorded) }); err != nil {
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

func launch(ctx context.Context, listed Terminal, dir, program string, args []string) (*terminal, error) {
	cmd := exec.CommandContext(context.WithoutCancel(ctx), program, args...) //nolint:gosec // Running the owner's shell and commands is what a terminal is for.
	cmd.Dir = dir
	now := time.Now()
	listed.StartedAt, listed.Epoch = now.Unix(), now.UnixNano()
	started := tree.Tree{Tag: listed.ID.String() + "/" + strconv.FormatInt(listed.Epoch, 10)}
	cmd.Env = append(os.Environ(), "TERM=xterm-256color", "COLORTERM=truecolor", "TERM_PROGRAM=Nyte", started.Env())

	screen, err := libghostty.NewTerminal(libghostty.WithSize(listed.Columns, listed.Rows), libghostty.WithMaxScrollbackBytes(logLimit), libghostty.WithContinuationMaxBytes(continuationLimit))
	if err != nil {
		return nil, err
	}

	master, err := open(cmd, &pty.Winsize{Cols: listed.Columns, Rows: listed.Rows})
	if err != nil {
		screen.Close()

		return nil, err
	}

	listed.PID, listed.Exit = cmd.Process.Pid, nil
	started.Session = cmd.Process.Pid

	return &terminal{
		Terminal: listed,
		cmd:      cmd,
		master:   master,
		launch:   started,
		screen:   screen,
		returned: make(chan struct{}),
		exited:   make(chan struct{}),
		wrote:    make(chan struct{}),
		viewers:  map[*viewer]bool{},
		viewed:   make(chan struct{}),
	}, nil
}

func (t *Terminals) abandon(term *terminal) {
	_ = syscall.Kill(-term.PID, syscall.SIGKILL)
	_ = term.master.Close()
	term.screen.Close()

	t.running.Go(func() { _ = term.cmd.Wait() })
}

func (t *Terminals) listen(term *terminal) {
	term.settle = time.AfterFunc(settleFor, func() { t.readBusy(term) })
	term.changed = t.advance()
	t.terminals[term.ID] = term

	t.running.Go(func() { t.run(term) })
}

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
	if err := requireSize(p.Columns, p.Rows); err != nil {
		return written{}, err
	}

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

	if term.screen == nil {
		return written{}, notFound(p.ID)
	}

	if err := term.screen.Resize(p.Columns, p.Rows, 0, 0); err != nil {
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

	if term.screen != nil {
		term.screen.Close()
		term.screen = nil
	}

	delete(t.terminals, p.ID)

	return written{Cursor: t.advance()}, nil
}

func (t *Terminals) Start(ctx context.Context, listed Terminal) error {
	_, err := t.start(ctx, api.Owner{}, startParams{ID: listed.ID, Folder: listed.Folder, Command: listed.Command, Chat: listed.Chat, Columns: listed.Columns, Rows: listed.Rows})

	return err
}

func (t *Terminals) Exited(termID id.Terminal) (returned, exited <-chan struct{}, err error) {
	term, err := t.find(termID)
	if err != nil {
		return nil, nil, err
	}

	return term.returned, term.exited, nil
}

func (t *Terminals) Text(termID id.Terminal) (string, *Exit, error) {
	term, err := t.find(termID)
	if err != nil {
		return "", nil, err
	}

	t.mu.Lock()
	defer t.mu.Unlock()

	if term.screen == nil {
		return "", term.Exit, nil
	}

	plain, err := libghostty.NewFormatter(term.screen, libghostty.WithFormatterFormat(libghostty.FormatterFormatPlain), libghostty.WithFormatterUnwrap(true), libghostty.WithFormatterTrim(true))
	if err != nil {
		return "", nil, err
	}

	defer plain.Close()

	text, err := plain.FormatString()

	return text, term.Exit, err
}

func (t *Terminals) Stop(ctx context.Context, termID id.Terminal) error {
	_, err := t.stop(ctx, api.Owner{}, idParams{ID: termID})

	return err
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

func requireSize(columns, rows uint16) error {
	if columns == 0 || rows == 0 {
		return &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("a terminal of %d columns by %d rows has no room; give at least one of each", columns, rows)}
	}

	return nil
}

func notFound(termID id.Terminal) error {
	return &api.Error{Code: api.CodeNotFound, Message: fmt.Sprintf("terminal %s doesn't exist", termID)}
}

func (t *Terminals) readBusy(term *terminal) {
	var group int

	err := term.control(func(fd int) (err error) {
		group, err = unix.IoctlGetInt(fd, unix.TIOCGPGRP)

		return err
	})
	if err != nil {
		return
	}

	resume := resumeOf(group)

	var argv []string

	var dir string

	if resume != nil {
		argv, dir = resume.Argv, resume.Dir
	}

	t.mu.Lock()

	busy := group != term.PID
	moved := !slices.Equal(argv, term.Resume) || dir != term.resumeDir

	if term.Exit != nil || (busy == term.Busy && !moved) {
		t.mu.Unlock()

		return
	}

	term.Busy, term.Resume, term.resumeDir = busy, argv, dir
	term.changed = t.advance()
	t.mu.Unlock()

	if !moved {
		return
	}

	if err := t.store.Write(context.Background(), func(tx *store.Tx) error { return store.SetTerminalResume(context.Background(), tx, term.ID, resume) }); err != nil {
		t.log.Error("couldn't record how to resume a terminal's agent", "terminal", term.ID, "error", err)
	}
}

func (t *Terminals) relaunch(ctx context.Context, listed Terminal, resume store.Resume) error {
	listed.Command, listed.Resume = "", resume.Argv

	shell := loginShell()
	then := commandLine(resume.Argv) + "; exec " + commandLine([]string{shell}) + " -l"

	term, err := launch(ctx, listed, resume.Dir, shell, []string{"-l", "-i", "-c", then})
	if err != nil {
		return err
	}

	term.resumeDir = resume.Dir

	if err = t.store.Write(ctx, func(tx *store.Tx) error { return store.RelaunchTerminal(ctx, tx, term.ID, term.PID, term.StartedAt) }); err != nil {
		t.abandon(term)

		return err
	}

	t.listen(term)

	return nil
}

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
