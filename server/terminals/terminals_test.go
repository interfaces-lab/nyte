//go:build darwin || linux

package terminals_test

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync/atomic"
	"testing"
	"time"
	"uuid"

	"github.com/coder/websocket"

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
func TestMain(m *testing.M) {
	home, err := os.MkdirTemp("", "nyte-terminals-home-")
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}

	for name, value := range map[string]string{"HOME": home, "SHELL": "/bin/sh", "ENV": ""} {
		if err := os.Setenv(name, value); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
	}

	code := m.Run()

	_ = os.RemoveAll(home)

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

// records opens a store of its own for the test, with chat in it.
func records(t *testing.T) *store.Store {
	t.Helper()

	opened, err := store.Open(t.Context(), filepath.Join(t.TempDir(), "nyte.db"))
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = opened.Close() })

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

	terms := terminals.New(recorded)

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

// list holds what a watcher of the list holds after the events so far.
type list struct {
	events <-chan terminals.Listed
	held   map[string]terminals.Terminal
}

func watch(t *testing.T, r *rig) *list {
	t.Helper()

	return &list{events: follow[terminals.Listed](t, t.Context(), r, "terminals.watch", params{}), held: map[string]terminals.Terminal{}}
}

// seen reads events until the terminal is as wanted, and checks that the
// event that showed it had a cursor no later than the one the change
// answered. wanted is given false when the terminal isn't listed.
func (l *list) seen(t *testing.T, what, term string, cursor terminals.Cursor, wanted func(terminals.Terminal, bool) bool) terminals.Terminal {
	t.Helper()

	deadline := time.After(within)

	for {
		select {
		case event := <-l.events:
			if event.Snapshot {
				clear(l.held)
			}

			for _, listed := range event.Terminals {
				l.held[listed.ID.String()] = listed
			}

			for _, gone := range event.Removed {
				delete(l.held, gone.String())
			}

			listed, ok := l.held[term]
			if !wanted(listed, ok) {
				continue
			}

			if event.Cursor > cursor {
				t.Errorf("the event with %s has the cursor %d, after %d, which the change answered", what, event.Cursor, cursor)
			}

			return listed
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

			// A viewer with no offset gets everything, from the first byte.
			if began := event.Offset - int64(len(event.Data)); event.Reset != (o.at < 0) || began != max(o.at, 0) {
				t.Fatalf("an event of %q begins at %d, reset %v, after an event that ended at %d", event.Data, began, event.Reset, o.at)
			}

			o.text, o.at = o.text+event.Data, event.Offset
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

	list.seen(t, "the terminal started", term, started.Cursor, func(listed terminals.Terminal, ok bool) bool {
		return ok && listed.Command == "cat; stty size; cat" && listed.Columns == 80 && listed.PID > 0 && listed.Exit == nil
	})

	viewing, leave := context.WithCancel(t.Context())
	first := attach(t, viewing, r, params{"id": term})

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

	back := attach(t, t.Context(), r, params{"id": term, "after": first.at})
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

// TestAResetStartsAtALine prints more than the log keeps and then attaches
// without an offset.
func TestAResetStartsAtALine(t *testing.T) {
	t.Parallel()

	const (
		kept = 2 << 20

		// head counts 3,000,000 bytes of eleven-byte lines, and the PTY
		// prints each newline as a carriage return and a newline.
		line    = len("0123456789\r\n")
		printed = 3_000_000/11*line + 3
	)

	r := start(t)
	list := watch(t, r)
	term := newID()

	call[written](t, r, "terminals.start", params{"id": term, "folder": t.TempDir(), "command": "yes 0123456789 | head -c 3000000", "columns": 80, "rows": 24})
	list.seen(t, "the exit", term, ^terminals.Cursor(0), func(listed terminals.Terminal, _ bool) bool { return listed.Exit != nil })

	var (
		events int
		from   int64
		at     int64
		sent   strings.Builder
	)

	for event := range follow[terminals.Output](t, t.Context(), r, "terminals.attach", params{"id": term}) {
		began := event.Offset - int64(len(event.Data))

		switch {
		case events == 0 && !event.Reset:
			t.Fatalf("the first event without an offset doesn't say reset")
		case events == 0:
			from = began
		case event.Reset || began != at:
			t.Fatalf("event %d begins at %d, reset %v, after one that ended at %d", events, began, event.Reset, at)
		}

		if len(event.Data) > 64<<10 {
			t.Errorf("event %d carries %d bytes, over 64 KiB", events, len(event.Data))
		}

		sent.WriteString(event.Data)

		events, at = events+1, event.Offset
	}

	if dropped := int64(printed - kept); from <= dropped || from-dropped > int64(line) || from%int64(line) != 0 {
		t.Errorf("the reset starts at %d; want the first line after %d, the first byte kept", from, dropped)
	}

	if at != int64(printed) || int64(sent.Len()) != at-from {
		t.Errorf("the events end at %d with %d bytes from %d; want them to end at %d, the bytes printed", at, sent.Len(), from, printed)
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

	recorded := records(t)
	first := serve(t, recorded)
	exited, running := newID(), newID()

	call[written](t, first, "terminals.start", params{"id": exited, "folder": t.TempDir(), "command": "exit 3", "chat": chat.String(), "columns": 80, "rows": 24})
	watch(t, first).seen(t, "the exit", exited, ^terminals.Cursor(0), func(listed terminals.Terminal, _ bool) bool { return listed.Exit != nil })
	call[written](t, first, "terminals.start", params{"id": running, "folder": t.TempDir(), "command": "cat", "chat": chat.String(), "columns": 80, "rows": 24})

	second := serve(t, recorded)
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

	if again := call[terminals.Listed](t, serve(t, recorded), "terminals.list", params{}); len(again.Terminals) != 1 || again.Terminals[0].ID.String() != running {
		t.Errorf("after removing %s, a third server lists %+v, want only %s", exited, again.Terminals, running)
	}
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
