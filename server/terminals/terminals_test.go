//go:build darwin || linux

package terminals_test

import (
	"context"
	"encoding/base64"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"fmt"
	"io"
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
	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/connections"
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/nytetest"
	"github.com/interfaces-lab/nyte/server/store"
	"github.com/interfaces-lab/nyte/server/terminals"
)

const within = 10 * time.Second

type params = nytetest.Params

type written struct {
	Cursor terminals.Cursor `json:"cursor"`
}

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
			tick := time.NewTicker(20 * time.Millisecond)
			for {
				fmt.Println("working")
				<-tick.C
			}
		case slices.Contains(os.Args, "--become-sleep"):
			_, _ = os.Stdin.Read(make([]byte, 1))
			_ = syscall.Exec("/bin/sleep", []string{"sleep", "60"}, os.Environ())
		}

		_, _ = io.Copy(io.Discard, os.Stdin)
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

var chat = id.NewChat()

func start(tb testing.TB) *nytetest.Client {
	tb.Helper()

	return serve(tb, records(tb))
}

func records(tb testing.TB) *store.Store {
	tb.Helper()

	return recordsAt(tb, filepath.Join(tb.TempDir(), "nyte.db"))
}

func recordsAt(tb testing.TB, path string) *store.Store {
	tb.Helper()

	opened := open(tb, path)
	now := time.Now()

	if err := opened.Write(tb.Context(), func(tx *store.Tx) error {
		return store.InsertChat(tb.Context(), tx, store.Chat{ID: chat, Title: "terminals", CreatedAt: now, UpdatedAt: now})
	}); err != nil {
		tb.Fatal(err)
	}

	return opened
}

func serve(tb testing.TB, recorded *store.Store) *nytetest.Client {
	tb.Helper()
	return serveTerms(tb, recorded, terminals.New(recorded, nil, nil))
}

func serveTerms(tb testing.TB, recorded *store.Store, terms *terminals.Terminals) *nytetest.Client {
	tb.Helper()

	if err := terms.Recover(tb.Context()); err != nil {
		tb.Fatal(err)
	}
	tb.Cleanup(func() {
		if err := terms.Close(); err != nil {
			tb.Error(err)
		}
	})
	conversations := chats.New(recorded, nil, "test", nil, nil)
	registry := api.NewRegistry(slices.Concat(terms.Methods(), conversations.Methods())...)
	return nytetest.NewRegistry(tb, registry).Owner()
}

func newID() string {
	return "term_" + uuid.NewV7().String()
}

type list struct {
	events *nytetest.Stream
	latest terminals.Listed
}

func watch(r *nytetest.Client) *list {
	return &list{events: r.Watch("terminals.watch", params{})}
}

func (l *list) seen(t *testing.T, what, term string, cursor terminals.Cursor, wanted func(terminals.Terminal, bool) bool) terminals.Terminal {
	t.Helper()
	var match terminals.Terminal
	matches := func() bool {
		for _, item := range l.latest.Terminals {
			if item.ID.String() == term {
				match = item
				return wanted(item, true)
			}
		}
		return l.latest.Cursor != 0 && wanted(terminals.Terminal{}, false)
	}
	if !matches() {
		l.events.Until(func(event *nytetest.JSON) bool {
			l.latest = event.Decode[terminals.Listed]("")
			return matches()
		})
	}
	if l.latest.Cursor > cursor {
		t.Errorf("the event with %s has cursor %d, after %d", what, l.latest.Cursor, cursor)
	}
	return match
}

type output struct {
	events *nytetest.Stream
	text   string
	at     int64
	epoch  int64
}

func attach(r *nytetest.Client, term string, after, epoch int64) *output {
	return &output{events: r.Watch("terminals.attach", params{"id": term, "after": after, "epoch": epoch}), at: after, epoch: epoch}
}

func (o *output) until(t *testing.T, want string) {
	t.Helper()
	if strings.Contains(o.text, want) {
		return
	}
	o.events.Until(func(j *nytetest.JSON) bool {
		event := j.Decode[terminals.Output]("")
		if began := event.Offset - int64(len(event.Data)); event.Reset || began != o.at || event.Epoch != o.epoch {
			t.Fatalf("an event of %q begins at %d, reset %v, after an event that ended at %d", event.Data, began, event.Reset, o.at)
		}
		o.text, o.at, o.epoch = o.text+event.Data, event.Offset, event.Epoch
		return strings.Contains(o.text, want)
	})
}

func TestATerminalsLife(t *testing.T) {
	t.Parallel()

	r := start(t)
	list := watch(r)
	term := newID()

	begin := params{"id": term, "folder": t.TempDir(), "command": "cat; stty size; cat", "columns": 80, "rows": 24}
	started := r.Call("terminals.start", begin).Decode[written]("")

	if again := r.Call("terminals.start", begin).Decode[written](""); again.Cursor != started.Cursor {
		t.Errorf("a start sent again with the same ID moved the cursor from %d to %d", started.Cursor, again.Cursor)
	}

	if listed := r.Call("terminals.list", params{}).Decode[terminals.Listed](""); len(listed.Terminals) != 1 {
		t.Errorf("after two starts with one ID the list is %+v, want one terminal", listed.Terminals)
	}

	began := list.seen(t, "the terminal started", term, started.Cursor, func(listed terminals.Terminal, ok bool) bool {
		return ok && listed.Command == "cat; stty size; cat" && listed.Columns == 80 && listed.PID > 0 && listed.Exit == nil && listed.Epoch != 0
	})

	first := attach(r, term, 0, began.Epoch)

	r.Call("terminals.write", params{"id": term, "data": "hello\n"}).AssertOK()
	first.until(t, "hello\r\nhello\r\n")

	resized := r.Call("terminals.resize", params{"id": term, "columns": 100, "rows": 30}).Decode[written]("")
	list.seen(t, "the new size", term, resized.Cursor, func(listed terminals.Terminal, _ bool) bool {
		return listed.Columns == 100 && listed.Rows == 30
	})

	r.Call("terminals.write", params{"id": term, "data": "\x04"}).AssertOK()
	first.until(t, "30 100\r\n")
	first.events.Cancel()

	r.Call("terminals.write", params{"id": term, "data": "again\n"}).AssertOK()

	back := attach(r, term, first.at, first.epoch)
	back.until(t, "again\r\nagain\r\n")

	if strings.Contains(back.text, "hello") {
		t.Errorf("attached after %d, the output repeats what came before: %q", first.at, back.text)
	}

	r.Call("terminals.remove", params{"id": term}).AssertCode(api.CodeConflict)

	stopped := r.Call("terminals.stop", params{"id": term}).Decode[written]("")
	ended := list.seen(t, "the exit", term, stopped.Cursor, func(listed terminals.Terminal, _ bool) bool { return listed.Exit != nil })

	if ended.Exit.Code == nil || *ended.Exit.Code != -1 || ended.Busy {
		t.Errorf("a terminal ended by SIGHUP is listed with %+v, busy %v; want the code -1 and not busy", ended.Exit, ended.Busy)
	}

	back.events.End().AssertOK()

	removed := r.Call("terminals.remove", params{"id": term}).Decode[written]("")
	list.seen(t, "the terminal removed", term, removed.Cursor, func(_ terminals.Terminal, ok bool) bool { return !ok })

	r.Call("terminals.read", params{"id": term}).AssertCode(api.CodeNotFound)
}

func TestARenameLastsAndEveryWatcherSeesIt(t *testing.T) {
	t.Parallel()

	path := filepath.Join(t.TempDir(), "nyte.db")
	r := serve(t, recordsAt(t, path))
	first, second := watch(r), watch(r)
	term := newID()

	r.Call("terminals.start", params{"id": term, "folder": t.TempDir(), "command": "true", "columns": 80, "rows": 24}).AssertOK()
	exited := first.seen(t, "the exit", term, ^terminals.Cursor(0), func(listed terminals.Terminal, _ bool) bool { return listed.Exit != nil })

	renamed := r.Call("terminals.rename", params{"id": term, "title": "  dev server  "}).Decode[written]("")
	for _, watcher := range []*list{first, second} {
		watcher.seen(t, "the title", term, renamed.Cursor, func(listed terminals.Terminal, _ bool) bool { return listed.Title == "dev server" })
	}

	if again := r.Call("terminals.rename", params{"id": term, "title": "dev server"}).Decode[written](""); again.Cursor != renamed.Cursor {
		t.Errorf("renaming to the title it has moved the cursor from %d to %d", renamed.Cursor, again.Cursor)
	}

	r.Call("terminals.rename", params{"id": term, "title": "two\nlines"}).AssertCode(api.CodeBadRequest)
	r.Call("terminals.rename", params{"id": newID(), "title": "nobody"}).AssertCode(api.CodeNotFound)

	r.Call("terminals.rerun", params{"id": term}).AssertOK()
	again := first.seen(t, "the rerun's exit", term, ^terminals.Cursor(0), func(listed terminals.Terminal, _ bool) bool {
		return listed.Epoch != exited.Epoch && listed.Exit != nil
	})
	if again.Title != "dev server" {
		t.Errorf("a rerun lists the terminal titled %q, want dev server kept", again.Title)
	}

	if got := recovered(t, crash(t, path))[term].Title; got != "dev server" {
		t.Errorf("a server started again lists the terminal titled %q, want dev server", got)
	}

	cleared := r.Call("terminals.rename", params{"id": term, "title": ""}).Decode[written]("")
	first.seen(t, "the title taken away", term, cleared.Cursor, func(listed terminals.Terminal, _ bool) bool { return listed.Title == "" })

	if got := recovered(t, crash(t, path))[term].Title; got != "" {
		t.Errorf("after an empty rename, a server started again lists the title %q, want none", got)
	}
}

func TestAResetSendsTheScreenAsItIs(t *testing.T) {
	t.Parallel()

	const (
		line  = len("0123456789\r\n")
		flood = 3_000_000/11*line + 3
	)

	r := start(t)
	list := watch(r)
	term := newID()

	draw := `yes 0123456789 | head -c 3000000; printf '\033[?1049h\033[2J\033[HTOP\033[10;5HMIDDLE'`
	r.Call("terminals.start", params{"id": term, "folder": t.TempDir(), "command": draw, "columns": 80, "rows": 24}).AssertOK()
	list.seen(t, "the exit", term, ^terminals.Cursor(0), func(listed terminals.Terminal, _ bool) bool { return listed.Exit != nil })

	stream := r.Watch("terminals.attach", params{"id": term})
	event := stream.Next().Decode[terminals.Output]("")
	stream.End().AssertOK()
	stream.AssertNoMore()

	printed := int64(flood + len("\x1b[?1049h\x1b[2J\x1b[HTOP\x1b[10;5HMIDDLE"))
	if !event.Reset || event.Data != "" || event.Offset != printed {
		t.Fatalf("a viewer with no offset got %+v, want one reset at %d with no data", event, printed)
	}
	snapshot, err := base64.StdEncoding.DecodeString(event.Snapshot)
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

func TestBusySaysAProgramHasTheForeground(t *testing.T) {
	t.Parallel()

	r := start(t)
	list := watch(r)
	term := newID()

	started := r.Call("terminals.start", params{"id": term, "folder": t.TempDir(), "columns": 80, "rows": 24}).Decode[written]("")
	list.seen(t, "the shell idle", term, started.Cursor, func(listed terminals.Terminal, ok bool) bool { return ok && !listed.Busy })

	r.Call("terminals.write", params{"id": term, "data": "sleep 30\n"}).AssertOK()
	list.seen(t, "the shell busy", term, ^terminals.Cursor(0), func(listed terminals.Terminal, _ bool) bool { return listed.Busy })

	stopped := r.Call("terminals.stop", params{"id": term}).Decode[written]("")
	list.seen(t, "the exit", term, stopped.Cursor, func(listed terminals.Terminal, _ bool) bool { return listed.Exit != nil && !listed.Busy })
}

func TestAFloodNeverWaitsForASlowViewer(t *testing.T) { //nolint:paralleltest // It measures the heap, which other tests would grow.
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

	r.Call("terminals.start", params{"id": term, "folder": t.TempDir(), "command": "yes", "columns": 80, "rows": 24}).AssertOK()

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

	r.Call("terminals.stop", params{"id": term}).AssertOK()

	t.Logf("the fast viewer read %.1f MB/s over %v; the heap grew from %.1f MiB to a peak of %.1f MiB (%+.1f MiB)",
		float64(last-began)/elapsed.Seconds()/1e6, elapsed.Round(time.Millisecond), float64(before)/(1<<20), float64(peak)/(1<<20), (float64(peak)-float64(before))/(1<<20))

	if peak > before+growth {
		t.Errorf("the heap grew by %d bytes under a flood, more than %d", peak-before, growth)
	}
}

func TestWatchReplacesTheWholeSortedList(t *testing.T) {
	t.Parallel()
	r := start(t)
	events := r.Watch("terminals.watch", params{})
	initial := events.Next().Missing("snapshot").Missing("removed").Count("terminals", 0)
	r.Watch("terminals.watch", params{"after": initial.String("cursor")}).End().AssertCode(api.CodeBadRequest)
	ids := []string{newID(), newID()}
	slices.Sort(ids)
	for _, term := range []string{ids[1], ids[0]} {
		r.Call("terminals.start", params{"id": term, "folder": t.TempDir(), "command": "cat", "rows": 24, "columns": 80}).AssertOK()
	}
	resized := r.Call("terminals.resize", params{"id": ids[0], "rows": 30, "columns": 100}).Decode[terminals.Cursor]("cursor")
	events.Until(func(j *nytetest.JSON) bool { return j.Decode[terminals.Cursor]("cursor") >= resized }).
		Missing("snapshot").Missing("removed").Count("terminals", 2).
		Equals("terminals.0.id", ids[0]).Equals("terminals.0.rows", 30).Equals("terminals.1.id", ids[1])
	r.Call("terminals.stop", params{"id": ids[0]}).AssertOK()
	removed := r.Call("terminals.remove", params{"id": ids[0]}).Decode[terminals.Cursor]("cursor")
	events.Until(func(j *nytetest.JSON) bool { return j.Decode[terminals.Cursor]("cursor") >= removed }).
		Missing("removed").Count("terminals", 1).Equals("terminals.0.id", ids[1])
}

func TestAChatListsItsOwnTerminals(t *testing.T) {
	t.Parallel()

	r := start(t)
	mine, other := newID(), newID()

	r.Call("terminals.start", params{"id": mine, "folder": t.TempDir(), "command": "cat", "chat": chat.String(), "columns": 80, "rows": 24}).AssertOK()
	r.Call("terminals.start", params{"id": other, "folder": t.TempDir(), "command": "cat", "columns": 80, "rows": 24}).AssertOK()

	listed := r.Call("terminals.list", params{"chat": chat.String()}).Decode[terminals.Listed]("")
	if len(listed.Terminals) != 1 || listed.Terminals[0].ID.String() != mine || listed.Terminals[0].Chat == nil || *listed.Terminals[0].Chat != chat {
		t.Errorf("the chat's list is %+v, want only %s, in %s", listed.Terminals, mine, chat)
	}

	if everything := r.Call("terminals.list", params{}).Decode[terminals.Listed](""); len(everything.Terminals) != 2 {
		t.Errorf("the whole list has %d terminals, want 2", len(everything.Terminals))
	}

	r.Watch("terminals.watch", params{"chat": chat.String()}).Next().Count("terminals", 1).Equals("terminals.0.id", mine)

	nowhere := newID()
	r.Call("terminals.start", params{"id": nowhere, "folder": t.TempDir(), "chat": id.NewChat().String(), "columns": 80, "rows": 24}).AssertCode(api.CodeNotFound)

	r.Call("terminals.read", params{"id": nowhere}).AssertCode(api.CodeNotFound)
}

func TestAResizeCanCommitWithAChatDeletion(t *testing.T) {
	t.Parallel()

	recorded := records(t)
	owner := serve(t, recorded)
	other := owner.Dial()
	term := newID()
	owner.Call("terminals.start", params{
		"id": term, "folder": t.TempDir(), "chat": chat.String(), "columns": 80, "rows": 24,
		"command": `until [ "$(stty size)" = "30 90" ]; do :; done; echo RESIZED; read line`,
	}).AssertOK()
	output := attach(owner, term, 0, owner.Call("terminals.list", params{}).Decode[terminals.Listed]("").Terminals[0].Epoch)

	var resize *nytetest.Stream
	err := recorded.Write(t.Context(), func(tx *store.Tx) error {
		resize = other.Watch("terminals.resize", params{"id": term, "columns": 90, "rows": 30})
		output.until(t, "RESIZED")
		owner.Call("terminals.list", params{}).JSON().Equals("terminals.0.columns", 80).Equals("terminals.0.chat", chat.String())
		return store.DeleteChats(t.Context(), tx, []id.Chat{chat})
	})
	if err != nil {
		t.Fatal(err)
	}
	resize.End().AssertOK()
	owner.Call("terminals.list", params{}).JSON().Count("terminals", 1).Equals("terminals.0.columns", 90).Missing("terminals.0.chat")
}

func TestDeletingAChatReleasesLiveTerminals(t *testing.T) {
	t.Parallel()

	r := start(t)
	chatID := id.NewChat()
	term := newID()

	r.Call("chats.create", params{"id": chatID.String()}).AssertOK()
	r.Call("terminals.start", params{"id": term, "folder": t.TempDir(), "command": "cat", "chat": chatID.String(), "columns": 80, "rows": 24}).AssertOK()

	global := r.Watch("terminals.watch", params{})
	byChat := r.Watch("terminals.watch", params{"chat": chatID.String()})
	for _, events := range []*nytetest.Stream{global, byChat} {
		events.Next().Count("terminals", 1).Equals("terminals.0.id", term).Equals("terminals.0.chat", chatID.String()).Missing("terminals.0.exit")
	}
	r.Call("chats.delete", params{"chat": chatID.String()}).AssertOK()

	listed := r.Call("terminals.list", params{}).Decode[terminals.Listed]("")
	if len(listed.Terminals) != 1 || listed.Terminals[0].ID.String() != term || listed.Terminals[0].Exit != nil || listed.Terminals[0].Chat != nil {
		t.Errorf("after deleting %s, terminals.list returned %+v; want %s still running with no chat", chatID, listed.Terminals, term)
	}

	if filtered := r.Call("terminals.list", params{"chat": chatID.String()}).Decode[terminals.Listed](""); len(filtered.Terminals) != 0 {
		t.Errorf("after deleting %s, terminals.list for that chat returned %+v; want empty", chatID, filtered.Terminals)
	}

	caughtUp := func(j *nytetest.JSON) bool { return j.Decode[terminals.Cursor]("cursor") >= listed.Cursor }
	global.Until(caughtUp).Count("terminals", 1).Equals("terminals.0.id", term).Missing("terminals.0.chat").Missing("terminals.0.exit")
	byChat.Until(caughtUp).Count("terminals", 0).Missing("removed").Missing("snapshot")
	r.Call("terminals.stop", params{"id": term}).AssertOK()
}

func TestAServerStartedAgainListsWhatTheLastOneRan(t *testing.T) {
	t.Parallel()

	path := filepath.Join(t.TempDir(), "nyte.db")
	first := serve(t, recordsAt(t, path))
	exited, running := newID(), newID()

	first.Call("terminals.start", params{"id": exited, "folder": t.TempDir(), "command": "exit 3", "chat": chat.String(), "columns": 80, "rows": 24}).AssertOK()
	watch(first).seen(t, "the exit", exited, ^terminals.Cursor(0), func(listed terminals.Terminal, _ bool) bool { return listed.Exit != nil })
	first.Call("terminals.start", params{"id": running, "folder": t.TempDir(), "command": "cat", "chat": chat.String(), "columns": 80, "rows": 24}).AssertOK()

	restarted := crash(t, path)
	second := serve(t, restarted)
	listed := map[string]terminals.Terminal{}

	for _, term := range second.Call("terminals.list", params{"chat": chat.String()}).Decode[terminals.Listed]("").Terminals {
		listed[term.ID.String()] = term
	}

	if got := listed[exited].Exit; got == nil || got.Code == nil || *got.Code != 3 {
		t.Errorf("the terminal that exited is listed with %+v, want the code 3", got)
	}

	if got := listed[running].Exit; got == nil || got.Code != nil {
		t.Errorf("the terminal still running when the server went down is listed with %+v, want an exit with no code", got)
	}

	second.Call("terminals.write", params{"id": running, "data": "hello\n"}).AssertCode(api.CodeConflict)

	second.Call("terminals.remove", params{"id": exited}).AssertOK()

	if again := serve(t, restarted).Call("terminals.list", params{}).Decode[terminals.Listed](""); len(again.Terminals) != 1 || again.Terminals[0].ID.String() != running {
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
	list := watch(r)

	for _, c := range cases {
		term := newID()
		r.Call("terminals.start", params{"id": term, "folder": t.TempDir(), "columns": 80, "rows": 24}).AssertOK()
		r.Call("terminals.write", params{"id": term, "data": c.typed + "\r"}).AssertOK()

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

	first.Call("terminals.start", params{"id": agent, "folder": t.TempDir(), "chat": chat.String(), "columns": 80, "rows": 24}).AssertOK()
	first.Call("terminals.write", params{"id": agent, "data": "cd '" + folder + "' && claude --session-id " + session + "\r"}).AssertOK()
	first.Call("terminals.start", params{"id": plain, "folder": t.TempDir(), "columns": 80, "rows": 24}).AssertOK()
	first.Call("terminals.write", params{"id": plain, "data": "claude\r"}).AssertOK()

	list := watch(first)
	before := list.seen(t, "the agent's session", agent, ^terminals.Cursor(0), func(listed terminals.Terminal, _ bool) bool { return listed.Resume != nil })
	held := first.Call("terminals.read", params{"id": agent, "after": 0, "epoch": before.Epoch}).Decode[terminals.Output]("")
	list.seen(t, "the plain agent running", plain, ^terminals.Cursor(0), func(listed terminals.Terminal, _ bool) bool { return listed.Busy })

	second := serve(t, crash(t, path))
	listed := map[string]terminals.Terminal{}

	for _, term := range second.Call("terminals.list", params{}).Decode[terminals.Listed]("").Terminals {
		listed[term.ID.String()] = term
	}

	if got := listed[agent]; got.Exit != nil || got.Command != "" || got.Chat == nil || *got.Chat != chat || !slices.Equal(got.Resume, []string{"claude", "--resume", session}) {
		t.Errorf("the agent's terminal after the restart is %+v; want it running a shell again in its chat, resuming %s", got, session)
	}

	second.Call("terminals.read", params{"id": agent, "after": 0}).AssertCode(api.CodeBadRequest)

	if got := listed[plain]; got.Exit == nil || got.Exit.Code != nil {
		t.Errorf("the terminal whose agent named no session is %+v after the restart; want it lost", got.Exit)
	}

	resumed := attach(second, agent, 0, listed[agent].Epoch)
	resumed.until(t, "agent in "+folder+": claude --resume "+session)

	if stale := second.Call("terminals.read", params{"id": agent, "after": 1, "epoch": held.Epoch}).Decode[terminals.Output](""); held.Offset < 2 || !stale.Reset || stale.Snapshot == "" || stale.Epoch == held.Epoch {
		t.Errorf("an offset from the agent's earlier process read %+v after the relaunch, want a reset with the new process's screen", stale)
	}
}

func open(tb testing.TB, path string) *store.Store {
	tb.Helper()

	opened, err := store.Open(tb.Context(), path)
	if err != nil {
		tb.Fatal(err)
	}

	tb.Cleanup(func() { _ = opened.Close() })

	return opened
}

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

func recovered(t *testing.T, recorded *store.Store) map[string]terminals.Terminal {
	t.Helper()

	found := map[string]terminals.Terminal{}

	for _, term := range serve(t, recorded).Call("terminals.list", params{}).Decode[terminals.Listed]("").Terminals {
		found[term.ID.String()] = term
	}

	return found
}

func TestATerminalReadsExitedOnlyOnceItsExitIsRecorded(t *testing.T) {
	t.Parallel()

	recorded := records(t)
	terms := terminals.New(recorded, nil, nil)
	r := serveTerms(t, recorded, terms)
	tid := id.NewTerminal()
	term := tid.String()
	r.Call("terminals.start", params{"id": term, "folder": t.TempDir(), "command": "read line; exit 0", "columns": 80, "rows": 24}).AssertOK()

	returned, _, err := terms.Exited(tid)
	if err != nil {
		t.Fatal(err)
	}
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
	func() {
		defer close(release)
		r.Call("terminals.write", params{"id": term, "data": "\r"}).AssertOK()
		select {
		case <-returned:
		case <-time.After(within):
			t.Error("shell did not exit")
		}
		r.Call("terminals.remove", params{"id": term}).AssertCode(api.CodeConflict)
	}()

	if err := <-writing; err != nil {
		t.Fatal(err)
	}

	watch(r).seen(t, "the exit", term, ^terminals.Cursor(0), func(listed terminals.Terminal, _ bool) bool { return listed.Exit != nil })
	r.Call("terminals.remove", params{"id": term}).AssertOK()

	if again := recovered(t, recorded); len(again) != 0 {
		t.Errorf("after the terminal was removed, a server started again lists %+v", again)
	}
}

func TestAStoppedAgentLeavesNothingToResume(t *testing.T) {
	t.Parallel()

	recorded := records(t)
	r := serve(t, recorded)
	term := newID()

	r.Call("terminals.start", params{"id": term, "folder": t.TempDir(), "columns": 80, "rows": 24}).AssertOK()
	r.Call("terminals.write", params{"id": term, "data": "claude --session-id " + uuid.NewV7().String() + "\r"}).AssertOK()
	watch(r).seen(t, "the agent's session", term, ^terminals.Cursor(0), func(listed terminals.Terminal, _ bool) bool { return listed.Resume != nil })
	r.Call("terminals.stop", params{"id": term}).AssertOK()

	if got := recovered(t, recorded)[term]; got.Exit == nil || got.Exit.Code == nil || got.Resume != nil {
		t.Errorf("a stopped terminal is listed after a restart with exit %+v and resume %q, want an exit code and nothing to resume", got.Exit, got.Resume)
	}
}

func TestASizeOfNothingChangesNothing(t *testing.T) {
	t.Parallel()

	recorded := records(t)
	r := serve(t, recorded)
	term := newID()

	r.Call("terminals.start", params{"id": term, "folder": t.TempDir(), "columns": 80, "rows": 24}).AssertOK()

	for _, size := range []params{{"columns": 0, "rows": 24}, {"columns": 80, "rows": 0}} {
		size["id"] = term

		r.Call("terminals.resize", size).AssertCode(api.CodeBadRequest)
	}

	r.Call("terminals.start", params{"id": newID(), "folder": t.TempDir(), "columns": 0, "rows": 24}).AssertCode(api.CodeBadRequest)

	if listed := r.Call("terminals.list", params{}).Decode[terminals.Listed]("").Terminals; len(listed) != 1 || listed[0].Columns != 80 || listed[0].Rows != 24 {
		t.Errorf("after refused sizes the list holds %+v, want one terminal of 80 by 24", listed)
	}

	r.Call("terminals.stop", params{"id": term}).AssertOK()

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

	r.Call("terminals.start", params{"id": chatty, "folder": t.TempDir(), "columns": 80, "rows": 24}).AssertOK()
	r.Call("terminals.start", params{"id": quiet, "folder": t.TempDir(), "columns": 80, "rows": 24}).AssertOK()

	following, followingQuiet := watch(r), watch(r)

	r.Call("terminals.write", params{"id": chatty, "data": "claude --session-id " + session + " --chatty\r"}).AssertOK()
	r.Call("terminals.write", params{"id": quiet, "data": "claude --session-id " + session + " --become-sleep\r"}).AssertOK()

	followingQuiet.seen(t, "the agent's session", quiet, ^terminals.Cursor(0), func(listed terminals.Terminal, _ bool) bool { return listed.Resume != nil })
	r.Call("terminals.write", params{"id": quiet, "data": "\r"}).AssertOK()
	followingQuiet.seen(t, "the session gone once the agent became sleep", quiet, ^terminals.Cursor(0), func(listed terminals.Terminal, _ bool) bool { return listed.Resume == nil })
	following.seen(t, "the printing agent's session", chatty, ^terminals.Cursor(0), func(listed terminals.Terminal, _ bool) bool {
		return slices.Equal(listed.Resume, []string{"claude", "--resume", session})
	})

	if got := recovered(t, recorded)[quiet]; got.Exit == nil || got.Exit.Code != nil || got.Resume != nil {
		t.Errorf("the terminal whose agent left before the restart is %+v resuming %q, want it lost with nothing to resume", got.Exit, got.Resume)
	}
}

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

func printedUpTo(t *testing.T, r *nytetest.Client, term string, end int64) int64 {
	t.Helper()

	var epoch int64

	deadline := time.Now().Add(within)

	for at := int64(0); at < end; {
		if time.Now().After(deadline) {
			t.Fatalf("the terminal printed %d bytes within %v, want %d", at, within, end)
		}

		if epoch == 0 {
			epoch = r.Call("terminals.read", params{"id": term}).Decode[terminals.Output]("").Epoch

			continue
		}

		read := r.Call("terminals.read", params{"id": term, "after": at, "epoch": epoch}).Decode[terminals.Output]("")

		at = read.Offset
	}

	return epoch
}

func TestAResetNeverSplitsACharacter(t *testing.T) {
	t.Parallel()

	r := start(t)
	term := newID()

	r.Call("terminals.start", params{"id": term, "folder": t.TempDir(), "command": `stty -echo; printf 'A\342'; read line; printf '\202\254'; read line`, "columns": 80, "rows": 24}).AssertOK()
	epoch := printedUpTo(t, r, term, 1)

	reset := r.Call("terminals.read", params{"id": term}).Decode[terminals.Output]("")
	if !reset.Reset || reset.Offset != 1 {
		t.Fatalf("with half a character printed, a reset is at %d, reset %v; want it at 1, before the character", reset.Offset, reset.Reset)
	}

	r.Call("terminals.write", params{"id": term, "data": "\r"}).AssertOK()

	var rest terminals.Output

	for deadline := time.Now().Add(within); !strings.Contains(rest.Data, "€"); {
		if time.Now().After(deadline) {
			t.Fatalf("the rest of the character never came after the reset; the last read was %+v", rest)
		}

		rest = r.Call("terminals.read", params{"id": term, "after": reset.Offset, "epoch": epoch}).Decode[terminals.Output]("")
	}

	fresh := r.Call("terminals.read", params{"id": term}).Decode[terminals.Output]("")

	if got, want := screenOf(t, reset.Snapshot, rest.Data), screenOf(t, fresh.Snapshot, ""); got != want || !strings.HasPrefix(got, "A€") {
		t.Errorf("the reset's snapshot with what followed shows %q, and a fresh snapshot %q; want both to start A€", got, want)
	}
}

func TestALongUnfinishedSequenceStillGivesAScreen(t *testing.T) {
	t.Parallel()

	r := start(t)
	clipboard, flood := newID(), newID()

	r.Call("terminals.start", params{"id": clipboard, "folder": t.TempDir(), "command": `printf 'top\033]52;c;'; head -c 90000 /dev/zero | tr '\0' A; read line; printf '\007'; read line`, "columns": 80, "rows": 24}).AssertOK()
	printedUpTo(t, r, clipboard, 90000)

	if read := r.Call("terminals.read", params{"id": clipboard}).Decode[terminals.Output](""); !read.Reset || read.Snapshot == "" || !strings.HasPrefix(screenOf(t, read.Snapshot, ""), "top") {
		t.Errorf("in a 90 KB clipboard sequence, a read without an offset gave reset %v and a snapshot of %d bytes; want the screen", read.Reset, len(read.Snapshot))
	}

	r.Call("terminals.start", params{"id": flood, "folder": t.TempDir(), "command": `printf 'top\033]52;c;'; head -c 2200000 /dev/zero | tr '\0' A; read line; printf '\007'; read line`, "columns": 80, "rows": 24}).AssertOK()
	printedUpTo(t, r, flood, 2200000)

	r.Call("terminals.read", params{"id": flood}).AssertCode(api.CodeConflict)

	r.Call("terminals.write", params{"id": flood, "data": "\r"}).AssertOK()

	for deadline := time.Now().Add(within); ; {
		result := r.Call("terminals.read", params{"id": flood})
		if result.Err() == nil {
			result.JSON().Equals("reset", true).Has("snapshot")
			break
		}
		result.AssertCode(api.CodeConflict)
		if time.Now().After(deadline) {
			t.Fatal("sequence stayed incomplete")
		}

	}
}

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

	r.Call("terminals.start", params{"id": term, "folder": t.TempDir(), "columns": 80, "rows": 24}).AssertOK()
	r.Call("terminals.write", params{"id": term, "data": "nohup sleep 600 > '" + made[0] + "' 2>&1 &\r" + daemon + "='" + made[1] + "' '" + os.Args[0] + "'\r"}).AssertOK()

	job, left := holding(t, made[0]), holding(t, made[1])

	r.Call("terminals.stop", params{"id": term}).AssertOK()

	released(t, job, "a nohup job in its own process group")
	released(t, left, "a process in a session of its own")
}

func TestALostTerminalLeavesNothingRunning(t *testing.T) {
	t.Parallel()

	path := filepath.Join(t.TempDir(), "nyte.db")
	first := serve(t, recordsAt(t, path))
	term := newID()
	made := pipes(t, "daemon")

	first.Call("terminals.start", params{"id": term, "folder": t.TempDir(), "columns": 80, "rows": 24}).AssertOK()
	first.Call("terminals.write", params{"id": term, "data": daemon + "='" + made[0] + "' '" + os.Args[0] + "'\r"}).AssertOK()

	left := holding(t, made[0])

	serve(t, crash(t, path))

	released(t, left, "a process the lost terminal left in a session of its own")
}

func dialRaw(t *testing.T, r *nytetest.Client, term string) *websocket.Conn {
	t.Helper()

	conn, err := connections.Dial(t.Context(), r.Socket())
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
