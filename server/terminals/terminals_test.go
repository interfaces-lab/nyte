//go:build darwin || linux

package terminals_test

import (
	"context"
	"encoding/base64"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"sync/atomic"
	"syscall"
	"testing"
	"time"
	"uuid"

	"github.com/coder/websocket"
	"go.mitchellh.com/libghostty"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/client"
	"github.com/interfaces-lab/nyte/server/connections"
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store"
	"github.com/interfaces-lab/nyte/server/terminals"
)

// within is how long a test waits for a state it expects to see.
const within = 10 * time.Second

type params = map[string]any

type written struct {
	Cursor terminals.Cursor `json:"cursor"`
}

// TestMain makes the login shell plain sh with a home of its own, so a
// terminal started without a command doesn't run the user's profile.
// daemon and hold name the modes this test binary runs in to leave a
// process behind in a session of its own, holding a pipe open while it lives.
const (
	daemon = "NYTE_TEST_DAEMON"
	hold   = "NYTE_TEST_HOLD"
)

func TestMain(m *testing.M) {
	if pipe := os.Getenv(daemon); pipe != "" {
		left := exec.CommandContext(context.Background(), os.Args[0])
		left.Env = append(os.Environ(), daemon+"=", hold+"="+pipe)
		left.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
		_ = left.Start()

		os.Exit(0)
	}

	if pipe := os.Getenv(hold); pipe != "" {
		held, _ := os.OpenFile(pipe, os.O_WRONLY, 0)
		time.Sleep(10 * time.Minute)
		_ = held.Close()

		os.Exit(0)
	}

	if slices.Contains([]string{"claude", "codex", "opencode"}, filepath.Base(os.Args[0])) {
		folder, _ := os.Getwd()
		fmt.Printf("agent in %s: %s\n", folder, strings.Join(os.Args, " "))

		switch {
		case slices.Contains(os.Args, "--chatty"):
			for {
				fmt.Println("working")
				time.Sleep(20 * time.Millisecond)
			}
		case slices.Contains(os.Args, "--become-sleep"):
			time.Sleep(1500 * time.Millisecond)
			_ = syscall.Exec("/bin/sleep", []string{"sleep", "60"}, os.Environ())
		}

		time.Sleep(time.Hour)
		os.Exit(0)
	}

	agents, err := os.MkdirTemp("", "nyte-terminals-agents-")
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}

	self, err := os.Executable()
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}

	for _, agent := range []string{"claude", "codex", "opencode"} {
		if err = os.Symlink(self, filepath.Join(agents, agent)); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
	}

	home, err := os.MkdirTemp("", "nyte-terminals-home-")
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}

	// A shell started in a folder holding .eat-input reads a line as it
	// starts, as a profile that asks something would.
	startup := filepath.Join(home, "startup.sh")
	if err = os.WriteFile(startup, []byte("[ -f .eat-input ] && read -t 1 line\ntrue\n"), 0o600); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}

	for name, value := range map[string]string{"HOME": home, "SHELL": "/bin/sh", "ENV": startup, "PATH": agents + ":" + os.Getenv("PATH")} {
		if err := os.Setenv(name, value); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
	}

	code := m.Run()

	_ = os.RemoveAll(home)
	_ = os.RemoveAll(agents)

	os.Exit(code)
}

// rig is the terminals served on a real socket, and a client on it.
type rig struct {
	socket string
	owner  *client.Client
}

var chat = id.NewChat()

func start(t *testing.T) *rig {
	t.Helper()

	return serve(t, records(t))
}

func records(t *testing.T) *store.Store {
	t.Helper()

	return recordsAt(t, filepath.Join(t.TempDir(), "nyte.db"))
}

// recordsAt opens a store at path holding the chat the tests use.
func recordsAt(t *testing.T, path string) *store.Store {
	t.Helper()

	opened := open(t, path)
	now := time.Now()

	if err := opened.Write(t.Context(), func(tx *store.Tx) error {
		return store.InsertChat(t.Context(), tx, store.Chat{ID: chat, Title: "terminals", CreatedAt: now, UpdatedAt: now})
	}); err != nil {
		t.Fatal(err)
	}

	return opened
}

func serve(t *testing.T, recorded *store.Store) *rig {
	t.Helper()

	folder, err := os.MkdirTemp("/tmp", "nt-") //nolint:usetesting // t.TempDir is too long for a Unix socket path.
	if err != nil {
		t.Fatal(err)
	}

	terms := terminals.New(recorded, nil)

	if err := terms.Recover(t.Context()); err != nil {
		t.Fatal(err)
	}

	socket := filepath.Join(folder, "s")
	serving, stop := context.WithCancel(context.Background())
	served := make(chan error, 1)

	go func() {
		served <- connections.Serve(serving, api.NewRegistry(terms.Methods()...), slog.New(slog.NewTextHandler(io.Discard, nil)),
			connections.Socket{Path: socket, Caller: func(uint64) api.Caller { return api.Owner{} }})
	}()

	t.Cleanup(func() {
		stop()

		if err := <-served; err != nil {
			t.Errorf("the server stopped with %v", err)
		}

		if err := terms.Close(); err != nil {
			t.Errorf("closing the terminals: %v", err)
		}

		_ = os.RemoveAll(folder)
	})

	deadline := time.Now().Add(within)

	for {
		owner, err := client.Dial(t.Context(), socket)
		if err == nil {
			t.Cleanup(func() { _ = owner.Close() })

			return &rig{socket: socket, owner: owner}
		}

		if time.Now().After(deadline) {
			t.Fatalf("the server never listened on %s: %v", socket, err)
		}

		time.Sleep(time.Millisecond)
	}
}

func newID() string {
	return "term_" + uuid.NewV7().String()
}

func call[R any](t *testing.T, r *rig, method string, input params) R {
	t.Helper()

	var got R

	if err := r.owner.Call(t.Context(), method, input, &got); err != nil {
		t.Fatalf("%s %v: %v", method, input, err)
	}

	return got
}

// refused makes a call that must be refused, and returns the refusal.
func refused(t *testing.T, r *rig, method string, input params) *api.Error {
	t.Helper()

	err := r.owner.Call(t.Context(), method, input, nil)

	refusal, ok := errors.AsType[*api.Error](err)
	if !ok {
		t.Fatalf("%s %v answered %v, want a refusal", method, input, err)
	}

	return refusal
}

// follow opens a stream under ctx. Its events come on the channel, which
// closes when the call ends.
func follow[E any](t *testing.T, ctx context.Context, r *rig, method string, input params) <-chan E {
	t.Helper()

	events := make(chan E)
	ended := make(chan struct{})

	go func() {
		defer close(ended)
		defer close(events)

		_ = r.owner.Stream(ctx, method, input, func(event jsontext.Value) error {
			var got E

			if err := json.Unmarshal(event, &got); err != nil {
				return err
			}

			select {
			case events <- got:
				return nil
			case <-ctx.Done():
				return ctx.Err()
			}
		}, nil)
	}()

	t.Cleanup(func() { <-ended })

	return events
}

// list holds what a watcher of the list holds after the events so far, and
// the cursor of the event that last changed each terminal.
type list struct {
	events <-chan terminals.Listed
	held   map[string]terminals.Terminal
	at     map[string]terminals.Cursor
	read   bool
}

func watch(t *testing.T, r *rig) *list {
	t.Helper()

	return &list{events: follow[terminals.Listed](t, t.Context(), r, "terminals.watch", params{}), held: map[string]terminals.Terminal{}, at: map[string]terminals.Cursor{}}
}

// seen reads events until the terminal is as wanted, unless it already is,
// and checks that the event that showed it had a cursor no later than the
// one the change answered. wanted is given false when the terminal isn't
// listed.
func (l *list) seen(t *testing.T, what, term string, cursor terminals.Cursor, wanted func(terminals.Terminal, bool) bool) terminals.Terminal {
	t.Helper()

	deadline := time.After(within)

	for {
		if listed, ok := l.held[term]; l.read && wanted(listed, ok) {
			if l.at[term] > cursor {
				t.Errorf("the event with %s has the cursor %d, after %d, which the change answered", what, l.at[term], cursor)
			}

			return listed
		}

		select {
		case event := <-l.events:
			if event.Snapshot {
				clear(l.held)
			}

			l.read = true

			if event.Snapshot {
				clear(l.at)
			}

			for _, listed := range event.Terminals {
				l.held[listed.ID.String()] = listed
				l.at[listed.ID.String()] = event.Cursor
			}

			for _, gone := range event.Removed {
				delete(l.held, gone.String())
				l.at[gone.String()] = event.Cursor
			}
		case <-deadline:
			t.Fatalf("no event within %v with %s: the watcher holds %+v", within, what, l.held[term])
		}
	}
}

// output is what a viewer has read of a terminal's output.
type output struct {
	events <-chan terminals.Output
	text   string
	at     int64
	epoch  int64
}

func attach(t *testing.T, ctx context.Context, r *rig, input params) *output {
	t.Helper()

	return &output{events: follow[terminals.Output](t, ctx, r, "terminals.attach", input), at: -1}
}

// until reads events until the text holds want. Each event must start where
// the one before ended; the text here is ASCII, so its length is its bytes.
// at is -1 until the first event.
func (o *output) until(t *testing.T, want string) {
	t.Helper()

	deadline := time.After(within)

	for !strings.Contains(o.text, want) {
		select {
		case event, open := <-o.events:
			if !open {
				t.Fatalf("the output ended before %q; it is %q", want, o.text)
			}

			if began := event.Offset - int64(len(event.Data)); event.Reset != (o.at < 0) || (!event.Reset && began != o.at) {
				t.Fatalf("an event of %q begins at %d, reset %v, after an event that ended at %d", event.Data, began, event.Reset, o.at)
			}

			o.text, o.at, o.epoch = o.text+event.Data, event.Offset, event.Epoch
		case <-deadline:
			t.Fatalf("no output within %v with %q; it is %q", within, want, o.text)
		}
	}
}

// TestATerminalsLife starts a terminal, types into it, resizes it, comes
// back to it, stops it and removes it.
func TestATerminalsLife(t *testing.T) {
	t.Parallel()

	r := start(t)
	list := watch(t, r)
	term := newID()

	// stty size runs between the two cats, on the same PTY, and says the
	// size the PTY has.
	begin := params{"id": term, "folder": t.TempDir(), "command": "cat; stty size; cat", "columns": 80, "rows": 24}
	started := call[written](t, r, "terminals.start", begin)

	if again := call[written](t, r, "terminals.start", begin); again.Cursor != started.Cursor {
		t.Errorf("a start sent again with the same ID moved the cursor from %d to %d", started.Cursor, again.Cursor)
	}

	if listed := call[terminals.Listed](t, r, "terminals.list", params{}); len(listed.Terminals) != 1 {
		t.Errorf("after two starts with one ID the list is %+v, want one terminal", listed.Terminals)
	}

	began := list.seen(t, "the terminal started", term, started.Cursor, func(listed terminals.Terminal, ok bool) bool {
		return ok && listed.Command == "cat; stty size; cat" && listed.Columns == 80 && listed.PID > 0 && listed.Exit == nil && listed.Epoch != 0
	})

	viewing, leave := context.WithCancel(t.Context())
	first := attach(t, viewing, r, params{"id": term, "after": 0, "epoch": began.Epoch})
	first.at = 0

	call[api.None](t, r, "terminals.write", params{"id": term, "data": "hello\n"})
	first.until(t, "hello\r\nhello\r\n")

	resized := call[written](t, r, "terminals.resize", params{"id": term, "columns": 100, "rows": 30})
	list.seen(t, "the new size", term, resized.Cursor, func(listed terminals.Terminal, _ bool) bool {
		return listed.Columns == 100 && listed.Rows == 30
	})

	// Ctrl+D ends the first cat.
	call[api.None](t, r, "terminals.write", params{"id": term, "data": "\x04"})
	first.until(t, "30 100\r\n")
	leave()

	call[api.None](t, r, "terminals.write", params{"id": term, "data": "again\n"})

	back := attach(t, t.Context(), r, params{"id": term, "after": first.at, "epoch": first.epoch})
	back.at = first.at
	back.until(t, "again\r\nagain\r\n")

	if strings.Contains(back.text, "hello") {
		t.Errorf("attached after %d, the output repeats what came before: %q", first.at, back.text)
	}

	if refusal := refused(t, r, "terminals.remove", params{"id": term}); refusal.Code != api.CodeConflict {
		t.Errorf("removing a running terminal was refused with %s %q, want a conflict", refusal.Code, refusal.Message)
	}

	stopped := call[written](t, r, "terminals.stop", params{"id": term})
	ended := list.seen(t, "the exit", term, stopped.Cursor, func(listed terminals.Terminal, _ bool) bool { return listed.Exit != nil })

	if ended.Exit.Code == nil || *ended.Exit.Code != -1 || ended.Busy {
		t.Errorf("a terminal ended by SIGHUP is listed with %+v, busy %v; want the code -1 and not busy", ended.Exit, ended.Busy)
	}

	deadline := time.After(within)

	for open := true; open; {
		select {
		case _, open = <-back.events:
		case <-deadline:
			t.Fatalf("terminals.attach didn't end within %v of the exit", within)
		}
	}

	removed := call[written](t, r, "terminals.remove", params{"id": term})
	list.seen(t, "the terminal removed", term, removed.Cursor, func(_ terminals.Terminal, ok bool) bool { return !ok })

	if refusal := refused(t, r, "terminals.read", params{"id": term}); refusal.Code != api.CodeNotFound {
		t.Errorf("reading a removed terminal was refused with %s %q, want not_found", refusal.Code, refusal.Message)
	}
}

func TestAResetSendsTheScreenAsItIs(t *testing.T) {
	t.Parallel()

	const (
		// head counts 3,000,000 bytes of eleven-byte lines, and the PTY
		// prints each newline as a carriage return and a newline.
		line  = len("0123456789\r\n")
		flood = 3_000_000/11*line + 3
	)

	r := start(t)
	list := watch(t, r)
	term := newID()

	draw := `yes 0123456789 | head -c 3000000; printf '\033[?1049h\033[2J\033[HTOP\033[10;5HMIDDLE'`
	call[written](t, r, "terminals.start", params{"id": term, "folder": t.TempDir(), "command": draw, "columns": 80, "rows": 24})
	list.seen(t, "the exit", term, ^terminals.Cursor(0), func(listed terminals.Terminal, _ bool) bool { return listed.Exit != nil })

	var events []terminals.Output

	for event := range follow[terminals.Output](t, t.Context(), r, "terminals.attach", params{"id": term}) {
		events = append(events, event)
	}

	printed := int64(flood + len("\x1b[?1049h\x1b[2J\x1b[HTOP\x1b[10;5HMIDDLE"))
	if len(events) != 1 || !events[0].Reset || events[0].Data != "" || events[0].Offset != printed {
		t.Fatalf("a viewer with no offset got %d events, the first %+v; want one reset at %d with no data", len(events), events[0], printed)
	}

	snapshot, err := base64.StdEncoding.DecodeString(events[0].Snapshot)
	if err != nil {
		t.Fatal(err)
	}

	decoder, err := libghostty.NewSnapshotDecoderBytes(snapshot)
	if err != nil {
		t.Fatal(err)
	}

	defer decoder.Close()

	screen, err := decoder.Decode()
	if err != nil {
		t.Fatal(err)
	}

	defer screen.Close()

	formatter, err := libghostty.NewFormatter(screen, libghostty.WithFormatterFormat(libghostty.FormatterFormatPlain), libghostty.WithFormatterTrim(true))
	if err != nil {
		t.Fatal(err)
	}

	shown, err := formatter.FormatString()
	if err != nil {
		t.Fatal(err)
	}

	if want := "TOP\n\n\n\n\n\n\n\n\n    MIDDLE"; shown != want {
		t.Errorf("the snapshot shows %q, want %q", shown, want)
	}
}

// TestBusySaysAProgramHasTheForeground starts the login shell and runs a
// command in it.
func TestBusySaysAProgramHasTheForeground(t *testing.T) {
	t.Parallel()

	r := start(t)
	list := watch(t, r)
	term := newID()

	started := call[written](t, r, "terminals.start", params{"id": term, "folder": t.TempDir(), "columns": 80, "rows": 24})
	list.seen(t, "the shell idle", term, started.Cursor, func(listed terminals.Terminal, ok bool) bool { return ok && !listed.Busy })

	call[api.None](t, r, "terminals.write", params{"id": term, "data": "sleep 30\n"})
	list.seen(t, "the shell busy", term, ^terminals.Cursor(0), func(listed terminals.Terminal, _ bool) bool { return listed.Busy })

	stopped := call[written](t, r, "terminals.stop", params{"id": term})
	list.seen(t, "the exit", term, stopped.Cursor, func(listed terminals.Terminal, _ bool) bool { return listed.Exit != nil && !listed.Busy })
}

// TestAFloodGoesAtTheFastestViewersPace is the experiment in the workspace
// plan: yes in a terminal, one viewer that reads as fast as it can and one
// that reads an event a second. The fast viewer must keep moving and the
// server's memory must stay put. It doesn't run in parallel, so the heap is
// this test's alone.
func TestAFloodGoesAtTheFastestViewersPace(t *testing.T) {
	const (
		seconds = 5
		growth  = 64 << 20
	)

	r := start(t)
	term := newID()

	heap := func() uint64 {
		var stats runtime.MemStats

		runtime.GC()
		runtime.ReadMemStats(&stats)

		return stats.HeapAlloc
	}

	before := heap()

	call[written](t, r, "terminals.start", params{"id": term, "folder": t.TempDir(), "command": "yes", "columns": 80, "rows": 24})

	// Both viewers read frames off their own connection, so a slow one
	// leaves its frames on the socket for the server to wait on, as a slow
	// client would. The client package would read them into memory.
	fast, slow := dialRaw(t, r, term), dialRaw(t, r, term)

	var reached atomic.Int64

	go func() {
		for {
			at, err := nextOffset(t.Context(), fast)
			if err != nil {
				return
			}

			reached.Store(at)
		}
	}()

	tick := time.NewTicker(time.Second)
	defer tick.Stop()

	began, since := reached.Load(), time.Now()
	last, peak := began, uint64(0)

	for second := range seconds {
		<-tick.C

		if _, err := nextOffset(t.Context(), slow); err != nil {
			t.Fatalf("the slow viewer's read failed: %v", err)
		}

		at := reached.Load()
		if at <= last {
			t.Errorf("in second %d the fast viewer stayed at %d", second+1, at)
		}

		last, peak = at, max(peak, heap())
	}

	elapsed := time.Since(since)

	call[written](t, r, "terminals.stop", params{"id": term})

	t.Logf("the fast viewer read %.1f MB/s over %v; the heap grew from %.1f MiB to a peak of %.1f MiB (%+.1f MiB)",
		float64(last-began)/elapsed.Seconds()/1e6, elapsed.Round(time.Millisecond), float64(before)/(1<<20), float64(peak)/(1<<20), (float64(peak)-float64(before))/(1<<20))

	if peak > before+growth {
		t.Errorf("the heap grew by %d bytes under a flood, more than %d", peak-before, growth)
	}
}

func TestAChatListsItsOwnTerminals(t *testing.T) {
	t.Parallel()

	r := start(t)
	mine, other := newID(), newID()

	call[written](t, r, "terminals.start", params{"id": mine, "folder": t.TempDir(), "command": "cat", "chat": chat.String(), "columns": 80, "rows": 24})
	call[written](t, r, "terminals.start", params{"id": other, "folder": t.TempDir(), "command": "cat", "columns": 80, "rows": 24})

	listed := call[terminals.Listed](t, r, "terminals.list", params{"chat": chat.String()})
	if len(listed.Terminals) != 1 || listed.Terminals[0].ID.String() != mine || listed.Terminals[0].Chat == nil || *listed.Terminals[0].Chat != chat {
		t.Errorf("the chat's list is %+v, want only %s, in %s", listed.Terminals, mine, chat)
	}

	if everything := call[terminals.Listed](t, r, "terminals.list", params{}); len(everything.Terminals) != 2 {
		t.Errorf("the whole list has %d terminals, want 2", len(everything.Terminals))
	}

	first := <-follow[terminals.Listed](t, t.Context(), r, "terminals.watch", params{"chat": chat.String()})
	if !first.Snapshot || len(first.Terminals) != 1 || first.Terminals[0].ID.String() != mine {
		t.Errorf("the chat's watch began with %+v, want a snapshot of only %s", first, mine)
	}

	nowhere := newID()
	if refusal := refused(t, r, "terminals.start", params{"id": nowhere, "folder": t.TempDir(), "chat": id.NewChat().String(), "columns": 80, "rows": 24}); refusal.Code != api.CodeNotFound {
		t.Errorf("a start in a chat that doesn't exist was refused with %s %q, want not_found", refusal.Code, refusal.Message)
	}

	if refusal := refused(t, r, "terminals.read", params{"id": nowhere}); refusal.Code != api.CodeNotFound {
		t.Errorf("the refused start left a terminal behind: reading it was refused with %s, want not_found", refusal.Code)
	}
}

func TestAServerStartedAgainListsWhatTheLastOneRan(t *testing.T) {
	t.Parallel()

	path := filepath.Join(t.TempDir(), "nyte.db")
	first := serve(t, recordsAt(t, path))
	exited, running := newID(), newID()

	call[written](t, first, "terminals.start", params{"id": exited, "folder": t.TempDir(), "command": "exit 3", "chat": chat.String(), "columns": 80, "rows": 24})
	watch(t, first).seen(t, "the exit", exited, ^terminals.Cursor(0), func(listed terminals.Terminal, _ bool) bool { return listed.Exit != nil })
	call[written](t, first, "terminals.start", params{"id": running, "folder": t.TempDir(), "command": "cat", "chat": chat.String(), "columns": 80, "rows": 24})

	restarted := crash(t, path)
	second := serve(t, restarted)
	listed := map[string]terminals.Terminal{}

	for _, term := range call[terminals.Listed](t, second, "terminals.list", params{"chat": chat.String()}).Terminals {
		listed[term.ID.String()] = term
	}

	if got := listed[exited].Exit; got == nil || got.Code == nil || *got.Code != 3 {
		t.Errorf("the terminal that exited is listed with %+v, want the code 3", got)
	}

	if got := listed[running].Exit; got == nil || got.Code != nil {
		t.Errorf("the terminal still running when the server went down is listed with %+v, want an exit with no code", got)
	}

	if refusal := refused(t, second, "terminals.write", params{"id": running, "data": "hello\n"}); refusal.Code != api.CodeConflict {
		t.Errorf("typing into a lost terminal was refused with %s %q, want a conflict", refusal.Code, refusal.Message)
	}

	call[written](t, second, "terminals.remove", params{"id": exited})

	if again := call[terminals.Listed](t, serve(t, restarted), "terminals.list", params{}); len(again.Terminals) != 1 || again.Terminals[0].ID.String() != running {
		t.Errorf("after removing %s, a third server lists %+v, want only %s", exited, again.Terminals, running)
	}
}

func TestAnAgentNamingItsSessionCanBeResumed(t *testing.T) {
	t.Parallel()

	session := uuid.NewV7().String()

	cases := []struct {
		typed string
		want  []string
	}{
		{"claude --session-id " + session, []string{"claude", "--resume", session}},
		{"claude -r " + session, []string{"claude", "--resume", session}},
		{"claude --resume=" + session, []string{"claude", "--resume", session}},
		{"claude -r 'fix the build'", nil},
		{"claude", nil},
		{"codex resume thread-1", []string{"codex", "resume", "thread-1"}},
		{"codex resume --last", nil},
		{"opencode -s ses_1", []string{"opencode", "--session", "ses_1"}},
		{"opencode", nil},
		{"claude -- --session-id=" + session, nil},
		{"claude -- -r " + session, nil},
		{"claude -p --resume " + session + " hello", nil},
		{"codex resume --model example " + session, []string{"codex", "resume", session}},
		{"codex resume -i a.png b.png thread-2", nil},
		{"codex exec resume " + session, nil},
		{"opencode run --session ses_1 hello", nil},
	}

	r := start(t)
	list := watch(t, r)

	for _, c := range cases {
		term := newID()
		call[written](t, r, "terminals.start", params{"id": term, "folder": t.TempDir(), "columns": 80, "rows": 24})
		call[api.None](t, r, "terminals.write", params{"id": term, "data": c.typed + "\r"})

		got := list.seen(t, "the agent running", term, ^terminals.Cursor(0), func(listed terminals.Terminal, _ bool) bool {
			return listed.Busy && (c.want == nil || slices.Equal(listed.Resume, c.want))
		})

		if !slices.Equal(got.Resume, c.want) {
			t.Errorf("after %q the terminal resumes with %q, want %q", c.typed, got.Resume, c.want)
		}
	}
}

func TestALostAgentResumesInANewShell(t *testing.T) {
	t.Parallel()

	session := uuid.NewV7().String()
	folder, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}

	if err = os.WriteFile(filepath.Join(folder, ".eat-input"), nil, 0o600); err != nil {
		t.Fatal(err)
	}

	path := filepath.Join(t.TempDir(), "nyte.db")
	first := serve(t, recordsAt(t, path))
	agent, plain := newID(), newID()

	call[written](t, first, "terminals.start", params{"id": agent, "folder": t.TempDir(), "chat": chat.String(), "columns": 80, "rows": 24})
	call[api.None](t, first, "terminals.write", params{"id": agent, "data": "cd '" + folder + "' && claude --session-id " + session + "\r"})
	call[written](t, first, "terminals.start", params{"id": plain, "folder": t.TempDir(), "columns": 80, "rows": 24})
	call[api.None](t, first, "terminals.write", params{"id": plain, "data": "claude\r"})

	list := watch(t, first)
	before := list.seen(t, "the agent's session", agent, ^terminals.Cursor(0), func(listed terminals.Terminal, _ bool) bool { return listed.Resume != nil })
	held := call[terminals.Output](t, first, "terminals.read", params{"id": agent, "after": 0, "epoch": before.Epoch})
	list.seen(t, "the plain agent running", plain, ^terminals.Cursor(0), func(listed terminals.Terminal, _ bool) bool { return listed.Busy })

	second := serve(t, crash(t, path))
	listed := map[string]terminals.Terminal{}

	for _, term := range call[terminals.Listed](t, second, "terminals.list", params{}).Terminals {
		listed[term.ID.String()] = term
	}

	if got := listed[agent]; got.Exit != nil || got.Command != "" || got.Chat == nil || *got.Chat != chat || !slices.Equal(got.Resume, []string{"claude", "--resume", session}) {
		t.Errorf("the agent's terminal after the restart is %+v; want it running a shell again in its chat, resuming %s", got, session)
	}

	if refusal := refused(t, second, "terminals.read", params{"id": agent, "after": 0}); refusal.Code != api.CodeBadRequest {
		t.Errorf("an offset without its epoch was answered %s %q, want bad_request", refusal.Code, refusal.Message)
	}

	if got := listed[plain]; got.Exit == nil || got.Exit.Code != nil {
		t.Errorf("the terminal whose agent named no session is %+v after the restart; want it lost", got.Exit)
	}

	resumed := attach(t, t.Context(), second, params{"id": agent, "after": 0, "epoch": listed[agent].Epoch})
	resumed.at = 0
	resumed.until(t, "agent in "+folder+": claude --resume "+session)

	// Offset 1 is a place in the output of both processes, so only the epoch
	// tells them apart.
	if stale := call[terminals.Output](t, second, "terminals.read", params{"id": agent, "after": 1, "epoch": held.Epoch}); held.Offset < 2 || !stale.Reset || stale.Snapshot == "" || stale.Epoch == held.Epoch {
		t.Errorf("an offset from the agent's earlier process read %+v after the relaunch, want a reset with the new process's screen", stale)
	}
}

func open(t *testing.T, path string) *store.Store {
	t.Helper()

	opened, err := store.Open(t.Context(), path)
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = opened.Close() })

	return opened
}

// crash is what a server started after a crash finds: the records at path as
// they are on disk. The server that went down keeps running in the test and
// would go on writing to them, so the next server gets a copy.
func crash(t *testing.T, path string) *store.Store {
	t.Helper()

	copied := filepath.Join(t.TempDir(), "nyte.db")

	for _, suffix := range []string{"", "-wal"} {
		raw, err := os.ReadFile(path + suffix)
		if err != nil {
			t.Fatal(err)
		}

		if err := os.WriteFile(copied+suffix, raw, 0o600); err != nil {
			t.Fatal(err)
		}
	}

	return open(t, copied)
}

// recovered lists, by ID, what a server started again on the same records
// finds.
func recovered(t *testing.T, recorded *store.Store) map[string]terminals.Terminal {
	t.Helper()

	found := map[string]terminals.Terminal{}

	for _, term := range call[terminals.Listed](t, serve(t, recorded), "terminals.list", params{}).Terminals {
		found[term.ID.String()] = term
	}

	return found
}

func TestATerminalReadsExitedOnlyOnceItsExitIsRecorded(t *testing.T) {
	t.Parallel()

	recorded := records(t)
	r := serve(t, recorded)
	term := newID()

	call[written](t, r, "terminals.start", params{"id": term, "folder": t.TempDir(), "command": "read line; exit 0", "columns": 80, "rows": 24})

	held, release := make(chan struct{}), make(chan struct{})
	writing := make(chan error, 1)

	go func() {
		writing <- recorded.Write(t.Context(), func(*store.Tx) error {
			close(held)
			<-release

			return nil
		})
	}()

	<-held
	call[api.None](t, r, "terminals.write", params{"id": term, "data": "\r"})
	time.Sleep(300 * time.Millisecond)

	removing, stop := context.WithTimeout(t.Context(), 2*time.Second)
	err := r.owner.Call(removing, "terminals.remove", params{"id": term}, nil)
	stop()

	if refusal, ok := errors.AsType[*api.Error](err); !ok || refusal.Code != api.CodeConflict {
		t.Errorf("while its exit can't be recorded, removing the terminal answered %v, want a conflict at once: it isn't exited until its exit is recorded", err)
	}

	close(release)

	if err := <-writing; err != nil {
		t.Fatal(err)
	}

	watch(t, r).seen(t, "the exit", term, ^terminals.Cursor(0), func(listed terminals.Terminal, _ bool) bool { return listed.Exit != nil })
	call[written](t, r, "terminals.remove", params{"id": term})

	if again := recovered(t, recorded); len(again) != 0 {
		t.Errorf("after the terminal was removed, a server started again lists %+v", again)
	}
}

func TestAStoppedAgentLeavesNothingToResume(t *testing.T) {
	t.Parallel()

	recorded := records(t)
	r := serve(t, recorded)
	term := newID()

	call[written](t, r, "terminals.start", params{"id": term, "folder": t.TempDir(), "columns": 80, "rows": 24})
	call[api.None](t, r, "terminals.write", params{"id": term, "data": "claude --session-id " + uuid.NewV7().String() + "\r"})
	watch(t, r).seen(t, "the agent's session", term, ^terminals.Cursor(0), func(listed terminals.Terminal, _ bool) bool { return listed.Resume != nil })
	call[written](t, r, "terminals.stop", params{"id": term})

	if got := recovered(t, recorded)[term]; got.Exit == nil || got.Exit.Code == nil || got.Resume != nil {
		t.Errorf("a stopped terminal is listed after a restart with exit %+v and resume %q, want an exit code and nothing to resume", got.Exit, got.Resume)
	}
}

func TestASizeOfNothingChangesNothing(t *testing.T) {
	t.Parallel()

	recorded := records(t)
	r := serve(t, recorded)
	term := newID()

	call[written](t, r, "terminals.start", params{"id": term, "folder": t.TempDir(), "columns": 80, "rows": 24})

	for _, size := range []params{{"columns": 0, "rows": 24}, {"columns": 80, "rows": 0}} {
		size["id"] = term

		if refusal := refused(t, r, "terminals.resize", size); refusal.Code != api.CodeBadRequest {
			t.Errorf("resizing to %v answered %s %q, want bad_request", size, refusal.Code, refusal.Message)
		}
	}

	if refusal := refused(t, r, "terminals.start", params{"id": newID(), "folder": t.TempDir(), "columns": 0, "rows": 24}); refusal.Code != api.CodeBadRequest {
		t.Errorf("starting at 0 columns answered %s %q, want bad_request", refusal.Code, refusal.Message)
	}

	if listed := call[terminals.Listed](t, r, "terminals.list", params{}).Terminals; len(listed) != 1 || listed[0].Columns != 80 || listed[0].Rows != 24 {
		t.Errorf("after refused sizes the list holds %+v, want one terminal of 80 by 24", listed)
	}

	call[written](t, r, "terminals.stop", params{"id": term})

	if got := recovered(t, recorded)[term]; got.Columns != 80 || got.Rows != 24 {
		t.Errorf("after refused sizes the record is %d by %d, want 80 by 24", got.Columns, got.Rows)
	}
}

func TestAnAgentIsFollowedWhetherItPrintsOrNot(t *testing.T) {
	t.Parallel()

	recorded := records(t)
	r := serve(t, recorded)
	chatty, quiet := newID(), newID()
	session := uuid.NewV7().String()

	call[written](t, r, "terminals.start", params{"id": chatty, "folder": t.TempDir(), "columns": 80, "rows": 24})
	call[written](t, r, "terminals.start", params{"id": quiet, "folder": t.TempDir(), "columns": 80, "rows": 24})

	following, followingQuiet := watch(t, r), watch(t, r)

	call[api.None](t, r, "terminals.write", params{"id": chatty, "data": "claude --session-id " + session + " --chatty\r"})
	call[api.None](t, r, "terminals.write", params{"id": quiet, "data": "claude --session-id " + session + " --become-sleep\r"})

	followingQuiet.seen(t, "the agent's session", quiet, ^terminals.Cursor(0), func(listed terminals.Terminal, _ bool) bool { return listed.Resume != nil })
	followingQuiet.seen(t, "the session gone once the agent became sleep", quiet, ^terminals.Cursor(0), func(listed terminals.Terminal, _ bool) bool { return listed.Resume == nil })
	following.seen(t, "the printing agent's session", chatty, ^terminals.Cursor(0), func(listed terminals.Terminal, _ bool) bool {
		return slices.Equal(listed.Resume, []string{"claude", "--resume", session})
	})

	if got := recovered(t, recorded)[quiet]; got.Exit == nil || got.Exit.Code != nil || got.Resume != nil {
		t.Errorf("the terminal whose agent left before the restart is %+v resuming %q, want it lost with nothing to resume", got.Exit, got.Resume)
	}
}

// screenOf decodes a snapshot, applies data after it, and reads the screen
// as text.
func screenOf(t *testing.T, snapshot, data string) string {
	t.Helper()

	raw, err := base64.StdEncoding.DecodeString(snapshot)
	if err != nil {
		t.Fatal(err)
	}

	decoder, err := libghostty.NewSnapshotDecoderBytes(raw)
	if err != nil {
		t.Fatal(err)
	}

	defer decoder.Close()

	screen, err := decoder.Decode()
	if err != nil {
		t.Fatal(err)
	}

	defer screen.Close()

	screen.VTWrite([]byte(data))

	formatter, err := libghostty.NewFormatter(screen, libghostty.WithFormatterFormat(libghostty.FormatterFormatPlain), libghostty.WithFormatterTrim(true))
	if err != nil {
		t.Fatal(err)
	}

	shown, err := formatter.FormatString()
	if err != nil {
		t.Fatal(err)
	}

	return shown
}

// printedUpTo reads a terminal's output from its first byte until it has
// printed at least end bytes, and returns the epoch.
func printedUpTo(t *testing.T, r *rig, term string, end int64) int64 {
	t.Helper()

	var epoch int64

	deadline := time.Now().Add(within)

	for at := int64(0); at < end; {
		if time.Now().After(deadline) {
			t.Fatalf("the terminal printed %d bytes within %v, want %d", at, within, end)
		}

		if epoch == 0 {
			epoch = call[terminals.Output](t, r, "terminals.read", params{"id": term}).Epoch

			continue
		}

		read := call[terminals.Output](t, r, "terminals.read", params{"id": term, "after": at, "epoch": epoch})
		if read.Offset == at {
			time.Sleep(10 * time.Millisecond)
		}

		at = read.Offset
	}

	return epoch
}

func TestAResetNeverSplitsACharacter(t *testing.T) {
	t.Parallel()

	r := start(t)
	term := newID()

	call[written](t, r, "terminals.start", params{"id": term, "folder": t.TempDir(), "command": `stty -echo; printf 'A\342'; read line; printf '\202\254'; read line`, "columns": 80, "rows": 24})
	epoch := printedUpTo(t, r, term, 1)

	reset := call[terminals.Output](t, r, "terminals.read", params{"id": term})
	if !reset.Reset || reset.Offset != 1 {
		t.Fatalf("with half a character printed, a reset is at %d, reset %v; want it at 1, before the character", reset.Offset, reset.Reset)
	}

	call[api.None](t, r, "terminals.write", params{"id": term, "data": "\r"})

	var rest terminals.Output

	for deadline := time.Now().Add(within); !strings.Contains(rest.Data, "€"); {
		if time.Now().After(deadline) {
			t.Fatalf("the rest of the character never came after the reset; the last read was %+v", rest)
		}

		rest = call[terminals.Output](t, r, "terminals.read", params{"id": term, "after": reset.Offset, "epoch": epoch})
	}

	fresh := call[terminals.Output](t, r, "terminals.read", params{"id": term})

	if got, want := screenOf(t, reset.Snapshot, rest.Data), screenOf(t, fresh.Snapshot, ""); got != want || !strings.HasPrefix(got, "A€") {
		t.Errorf("the reset's snapshot with what followed shows %q, and a fresh snapshot %q; want both to start A€", got, want)
	}
}

func TestALongUnfinishedSequenceStillGivesAScreen(t *testing.T) {
	t.Parallel()

	r := start(t)
	clipboard, flood := newID(), newID()

	call[written](t, r, "terminals.start", params{"id": clipboard, "folder": t.TempDir(), "command": `printf 'top\033]52;c;'; head -c 90000 /dev/zero | tr '\0' A; read line; printf '\007'; read line`, "columns": 80, "rows": 24})
	printedUpTo(t, r, clipboard, 90000)

	if read := call[terminals.Output](t, r, "terminals.read", params{"id": clipboard}); !read.Reset || read.Snapshot == "" || !strings.HasPrefix(screenOf(t, read.Snapshot, ""), "top") {
		t.Errorf("in a 90 KB clipboard sequence, a read without an offset gave reset %v and a snapshot of %d bytes; want the screen", read.Reset, len(read.Snapshot))
	}

	call[written](t, r, "terminals.start", params{"id": flood, "folder": t.TempDir(), "command": `printf 'top\033]52;c;'; head -c 2200000 /dev/zero | tr '\0' A; read line; printf '\007'; read line`, "columns": 80, "rows": 24})
	printedUpTo(t, r, flood, 2200000)

	if refusal := refused(t, r, "terminals.read", params{"id": flood}); refusal.Code != api.CodeConflict {
		t.Errorf("in a sequence longer than a snapshot carries, a read without an offset answered %s %q, want a conflict to read again", refusal.Code, refusal.Message)
	}

	call[api.None](t, r, "terminals.write", params{"id": flood, "data": "\r"})

	for deadline := time.Now().Add(within); ; {
		var read terminals.Output

		err := r.owner.Call(t.Context(), "terminals.read", params{"id": flood}, &read)
		if err == nil && read.Reset && read.Snapshot != "" {
			break
		}

		if time.Now().After(deadline) {
			t.Fatalf("once the sequence ended, a read without an offset still answered %+v, %v", read.Reset, err)
		}

		time.Sleep(10 * time.Millisecond)
	}
}

// holding makes a pipe and returns its read end once a process has opened
// the write end.
func holding(t *testing.T, pipe string) *os.File {
	t.Helper()

	opened := make(chan *os.File, 1)

	go func() {
		held, _ := os.Open(pipe)
		opened <- held
	}()

	select {
	case held := <-opened:
		t.Cleanup(func() { _ = held.Close() })

		return held
	case <-time.After(within):
		t.Fatalf("nothing opened %s within %v", pipe, within)

		return nil
	}
}

// released waits for every process holding a pipe's write end to be gone.
func released(t *testing.T, held *os.File, what string) {
	t.Helper()

	ended := make(chan struct{})

	go func() {
		_, _ = io.ReadAll(held)
		close(ended)
	}()

	select {
	case <-ended:
	case <-time.After(5 * time.Second):
		t.Errorf("%s is still running", what)
	}
}

func pipes(t *testing.T, names ...string) []string {
	t.Helper()

	folder, err := os.MkdirTemp("/tmp", "nt-pipe-") //nolint:usetesting // a pipe path must stay short.
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = os.RemoveAll(folder) })

	made := make([]string, len(names))

	for i, name := range names {
		made[i] = filepath.Join(folder, name)

		if err := syscall.Mkfifo(made[i], 0o600); err != nil {
			t.Fatal(err)
		}
	}

	return made
}

func TestEverythingATerminalStartedEndsWhenItStops(t *testing.T) {
	t.Parallel()

	r := start(t)
	term := newID()
	made := pipes(t, "job", "daemon")

	call[written](t, r, "terminals.start", params{"id": term, "folder": t.TempDir(), "columns": 80, "rows": 24})
	call[api.None](t, r, "terminals.write", params{"id": term, "data": "nohup sleep 600 > '" + made[0] + "' 2>&1 &\r" + daemon + "='" + made[1] + "' '" + os.Args[0] + "'\r"})

	job, left := holding(t, made[0]), holding(t, made[1])

	call[written](t, r, "terminals.stop", params{"id": term})

	released(t, job, "a nohup job in its own process group")
	released(t, left, "a process in a session of its own")
}

func TestALostTerminalLeavesNothingRunning(t *testing.T) {
	t.Parallel()

	path := filepath.Join(t.TempDir(), "nyte.db")
	first := serve(t, recordsAt(t, path))
	term := newID()
	made := pipes(t, "daemon")

	call[written](t, first, "terminals.start", params{"id": term, "folder": t.TempDir(), "columns": 80, "rows": 24})
	call[api.None](t, first, "terminals.write", params{"id": term, "data": daemon + "='" + made[0] + "' '" + os.Args[0] + "'\r"})

	left := holding(t, made[0])

	serve(t, crash(t, path))

	released(t, left, "a process the lost terminal left in a session of its own")
}

// dialRaw attaches to a terminal on a connection of its own, whose frames
// are read only when asked for.
func dialRaw(t *testing.T, r *rig, term string) *websocket.Conn {
	t.Helper()

	conn, err := connections.Dial(t.Context(), r.socket)
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = conn.CloseNow() })

	request, err := json.Marshal(connections.Request{Type: "request", ID: "a", Method: "terminals.attach", Params: jsontext.Value(`{"id":"` + term + `"}`)})
	if err != nil {
		t.Fatal(err)
	}

	if err := conn.Write(t.Context(), websocket.MessageText, request); err != nil {
		t.Fatal(err)
	}

	return conn
}

// nextOffset reads one event from a raw connection and returns its offset.
func nextOffset(ctx context.Context, conn *websocket.Conn) (int64, error) {
	_, data, err := conn.Read(ctx)
	if err != nil {
		return 0, err
	}

	var frame connections.Frame

	if err := json.Unmarshal(data, &frame); err != nil {
		return 0, err
	}

	if frame.Type != "event" {
		return 0, fmt.Errorf("the attach answered %s %w before the flood ended", frame.Result, frame.Error)
	}

	var event terminals.Output

	if err := json.Unmarshal(frame.Event, &event); err != nil {
		return 0, err
	}

	return event.Offset, nil
}
