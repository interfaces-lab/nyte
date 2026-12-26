//go:build darwin || linux

package terminals_test

import (
	"bytes"
	"context"
	"encoding/binary"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strings"
	"sync/atomic"
	"syscall"
	"testing"
	"time"
	"uuid"

	"go.mitchellh.com/libghostty"

	"go.uber.org/goleak"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/internal/agentenv"
	"github.com/interfaces-lab/nyte/server/internal/data"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/internal/storetest"
	"github.com/interfaces-lab/nyte/server/modules/terminals"
	"github.com/interfaces-lab/nyte/server/store"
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
	if resumed, err := terminals.Resumed(os.Args[1:]); resumed {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}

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
	if err := goleak.Find(); code == 0 && err != nil {
		fmt.Fprintln(os.Stderr, "goleak:", err)
		code = 1
	}

	_ = os.RemoveAll(home)
	_ = os.RemoveAll(agents)

	os.Exit(code)
}

var chat = id.NewChat()

// itsServer is the home and the link the terminals of these tests are told of.
var itsServer = agentenv.Env{Home: "/the/servers/home", Bin: "/the/servers/bin"}

func start(tb testing.TB) *nytetest.Client {
	tb.Helper()

	return serve(tb, records(tb))
}

func records(tb testing.TB) *store.Store {
	tb.Helper()

	return recordsAt(tb, storetest.Database(tb))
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

	r, _ := serveTerms(tb, recorded)

	return r
}

func serveTerms(tb testing.TB, recorded *store.Store) (*nytetest.Client, *terminals.Terminals) {
	tb.Helper()

	lanes := data.New(tb.Context(), data.TicketTTL)
	terms := terminals.New(recorded, lanes, newActivity(tb), thisServer, itsServer, nil)
	if _, err := terms.Recover(tb.Context()); err != nil {
		tb.Fatal(err)
	}
	tb.Cleanup(func() {
		lanes.Close()
		if err := terms.Close(); err != nil {
			tb.Error(err)
		}
	})
	conversations, err := chats.New(nytetest.ChatsOptions(recorded))
	if err != nil {
		tb.Fatal(err)
	}
	registry := api.NewRegistry(slices.Concat(terms.Methods(), conversations.Methods())...)

	return nytetest.NewRoutes(tb, registry, map[string]http.Handler{"GET " + data.Path: lanes}).Owner(), terms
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

	if listed := r.First("terminals.watch", params{}).Decode[terminals.Listed](""); len(listed.Terminals) != 1 {
		t.Errorf("after two starts with one ID the list is %+v, want one terminal", listed.Terminals)
	}

	began := list.seen(t, "the terminal started", term, started.Cursor, func(listed terminals.Terminal, ok bool) bool {
		return ok && listed.Command == "cat; stty size; cat" && listed.Columns == 80 && listed.PID > 0 && listed.Exit == nil && listed.Epoch != 0
	})

	first := connect(t, r, term, "phone", "iPhone", began.Epoch, 0)

	r.Call("terminals.write", params{"id": term, "data": "hello\n"}).AssertOK()
	first.until("the echo", func() bool { return bytes.Contains(first.out, []byte("hello\r\nhello\r\n")) })

	first.want(100, 30, 1)
	list.seen(t, "the new size", term, ^terminals.Cursor(0), func(listed terminals.Terminal, _ bool) bool {
		return listed.Columns == 100 && listed.Rows == 30
	})

	r.Call("terminals.write", params{"id": term, "data": "\x04"}).AssertOK()
	first.until("the size", func() bool { return bytes.Contains(first.out, []byte("30 100\r\n")) })

	if err := first.conn.Close(); err != nil {
		t.Fatal(err)
	}

	r.Call("terminals.write", params{"id": term, "data": "again\n"}).AssertOK()

	back := connect(t, r, term, "phone", "iPhone", first.epoch, first.at)
	back.until("the echo", func() bool { return bytes.Contains(back.out, []byte("again\r\nagain\r\n")) })

	if back.snapshots != 0 || bytes.Contains(back.out, []byte("hello")) {
		t.Errorf("resumed after %d, the lane sent %d snapshots and %q; want only what followed", first.at, back.snapshots, back.out)
	}

	r.Call("terminals.remove", params{"id": term}).AssertCode(api.CodeConflict)

	stopped := r.Call("terminals.stop", params{"id": term}).Decode[written]("")
	ended := list.seen(t, "the exit", term, stopped.Cursor, func(listed terminals.Terminal, _ bool) bool { return listed.Exit != nil })

	if ended.Exit.Code == nil || *ended.Exit.Code != -1 || ended.Busy {
		t.Errorf("a terminal ended by SIGHUP is listed with %+v, busy %v; want the code -1 and not busy", ended.Exit, ended.Busy)
	}

	back.until("the exit", func() bool { return back.exited })

	removed := r.Call("terminals.remove", params{"id": term}).Decode[written]("")
	list.seen(t, "the terminal removed", term, removed.Cursor, func(_ terminals.Terminal, ok bool) bool { return !ok })

	r.Call("terminals.read", params{"id": term}).AssertCode(api.CodeNotFound)
}

func TestARenameLastsAndEveryWatcherSeesIt(t *testing.T) {
	t.Parallel()

	path := storetest.Database(t)
	r := serve(t, recordsAt(t, path))
	first, second := watch(r), watch(r)
	term := newID()

	r.Call("terminals.start", params{"id": term, "folder": t.TempDir(), "command": "true", "columns": 80, "rows": 24}).AssertOK()
	exited := first.seen(t, "the exit", term, ^terminals.Cursor(0), func(listed terminals.Terminal, _ bool) bool { return listed.Exit != nil })

	renamed := r.Call("terminals.rename", params{"id": term, "title": "  dev server  "}).Decode[written]("")
	for _, watcher := range []*list{first, second} {
		watcher.seen(t, "the title", term, renamed.Cursor, func(listed terminals.Terminal, _ bool) bool { return listed.Title == "dev server" })
	}

	r.Call("terminals.rename", params{"id": term, "title": "two\nlines"}).AssertCode(api.CodeBadRequest)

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

	v := connect(t, r, term, "phone", "iPhone", 0, -1)

	printed := int64(flood + len("\x1b[?1049h\x1b[2J\x1b[HTOP\x1b[10;5HMIDDLE"))
	if v.next() != 0x10 || v.at != printed {
		t.Fatalf("a fresh lane began at %d, want a snapshot at %d", v.at, printed)
	}

	if text, want := screenOf(t, v.snapshot, ""), "TOP\n\n\n\n\n\n\n\n\n    MIDDLE"; text != want {
		t.Errorf("the snapshot shows %q, want %q", text, want)
	}
}

func TestACommandIsToldItsServersHomeAndItsChatAndTheOwnersShellIsNot(t *testing.T) {
	t.Parallel()

	r := start(t)
	command, shell := newID(), newID()
	const tell = `echo "told $NYTE_HOME $NYTE_CHAT ${PATH%%:*} end"`

	r.Call("terminals.start", params{"id": command, "folder": t.TempDir(), "chat": chat.String(), "command": tell + "; read line", "columns": 200, "rows": 24}).AssertOK()
	ran := connect(t, r, command, "phone", "iPhone", epochOf(t, r, command), 0)
	want := []byte("told " + itsServer.Home + " " + chat.String() + " " + itsServer.Bin + " end")
	ran.until("the command's answer", func() bool { return bytes.Contains(ran.out, want) })

	r.Call("terminals.start", params{"id": shell, "folder": t.TempDir(), "chat": chat.String(), "columns": 200, "rows": 24}).AssertOK()
	r.Call("terminals.write", params{"id": shell, "data": tell + "\n"}).AssertOK()
	typed := connect(t, r, shell, "phone", "iPhone", epochOf(t, r, shell), 0)
	answer := regexp.MustCompile(`told [^$\r\n]* end`)
	typed.until("the shell's answer", func() bool { return answer.Match(typed.out) })
	if got := answer.Find(typed.out); bytes.Contains(got, []byte(itsServer.Home)) || bytes.Contains(got, []byte(chat.String())) || bytes.Contains(got, []byte(itsServer.Bin)) {
		t.Errorf("the owner's shell answered %q, want the environment the server had, without its home, link or the chat", got)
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

func TestATerminalStartedWithACommandIsBusyWhileItRuns(t *testing.T) {
	t.Parallel()

	r := start(t)
	list := watch(r)
	term := newID()

	started := r.Call("terminals.start", params{"id": term, "folder": t.TempDir(), "command": "exec sleep 600", "columns": 80, "rows": 24}).Decode[written]("")
	list.seen(t, "the command busy", term, started.Cursor, func(listed terminals.Terminal, ok bool) bool { return ok && listed.Busy })

	stopped := r.Call("terminals.stop", params{"id": term}).Decode[written]("")
	list.seen(t, "the exit", term, stopped.Cursor, func(listed terminals.Terminal, _ bool) bool { return listed.Exit != nil && !listed.Busy })
}

func TestAFloodNeverWaitsForASlowViewer(t *testing.T) { //nolint:paralleltest // It measures the heap, which other tests would grow.
	const (
		looks  = 5
		growth = 16 << 20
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

	fast, slow := connect(t, r, term, "fast", "Fast", 0, -1), connect(t, r, term, "slow", "Slow", 0, -1)

	var reached atomic.Int64

	go func() {
		for {
			frame, err := fast.conn.Read()
			if err != nil {
				return
			}

			if frame[0] != 0x11 {
				continue
			}

			at := int64(binary.LittleEndian.Uint64(frame[1:])) + int64(len(frame)-9)
			reached.Store(at)

			if fast.conn.Send(binary.LittleEndian.AppendUint64([]byte{0x03}, uint64(at))) != nil {
				return
			}
		}
	}()

	tick := time.NewTicker(300 * time.Millisecond)
	defer tick.Stop()

	began, since := reached.Load(), time.Now()
	last, peak := began, uint64(0)

	for look := range looks {
		<-tick.C

		slow.next()

		at := reached.Load()
		if at <= last {
			t.Errorf("at look %d the fast viewer had stayed at %d", look+1, at)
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
	events.Next().Missing("snapshot").Missing("removed").Count("terminals", 0)
	ids := []string{newID(), newID()}
	slices.Sort(ids)
	for _, term := range []string{ids[1], ids[0]} {
		r.Call("terminals.start", params{"id": term, "folder": t.TempDir(), "command": "cat", "rows": 24, "columns": 80}).AssertOK()
	}
	renamed := r.Call("terminals.rename", params{"id": ids[0], "title": "first"}).Decode[terminals.Cursor]("cursor")
	events.Until(func(j *nytetest.JSON) bool { return j.Decode[terminals.Cursor]("cursor") >= renamed }).
		Missing("snapshot").Missing("removed").Count("terminals", 2).
		Equals("terminals.0.id", ids[0]).Equals("terminals.0.title", "first").Equals("terminals.1.id", ids[1])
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

	listed := r.First("terminals.watch", params{"chat": chat.String()}).Decode[terminals.Listed]("")
	if len(listed.Terminals) != 1 || listed.Terminals[0].ID.String() != mine || listed.Terminals[0].Chat == nil || *listed.Terminals[0].Chat != chat {
		t.Errorf("the chat's list is %+v, want only %s, in %s", listed.Terminals, mine, chat)
	}

	if everything := r.First("terminals.watch", params{}).Decode[terminals.Listed](""); len(everything.Terminals) != 2 {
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
	term := newID()
	owner.Call("terminals.start", params{
		"id": term, "folder": t.TempDir(), "chat": chat.String(), "columns": 80, "rows": 24,
		"command": `until [ "$(stty size)" = "30 90" ]; do :; done; echo RESIZED; read line`,
	}).AssertOK()
	v := connect(t, owner, term, "phone", "iPhone", epochOf(t, owner, term), 0)

	err := recorded.Write(t.Context(), func(tx *store.Tx) error {
		v.ask(90, 30, 1)
		v.until("the resize", func() bool { return bytes.Contains(v.out, []byte("RESIZED")) })
		owner.First("terminals.watch", params{}).JSON().Equals("terminals.0.columns", 80).Equals("terminals.0.chat", chat.String())
		return store.DeleteChats(t.Context(), tx, []id.Chat{chat})
	})
	if err != nil {
		t.Fatal(err)
	}
	v.until("the SIZE was answered", func() bool { return v.answers > 0 })
	owner.First("terminals.watch", params{}).JSON().Count("terminals", 1).Equals("terminals.0.columns", 90).Missing("terminals.0.chat")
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

	listed := r.First("terminals.watch", params{}).Decode[terminals.Listed]("")
	if len(listed.Terminals) != 1 || listed.Terminals[0].ID.String() != term || listed.Terminals[0].Exit != nil || listed.Terminals[0].Chat != nil {
		t.Errorf("after deleting %s, terminals.watch began with %+v; want %s still running with no chat", chatID, listed.Terminals, term)
	}

	if filtered := r.First("terminals.watch", params{"chat": chatID.String()}).Decode[terminals.Listed](""); len(filtered.Terminals) != 0 {
		t.Errorf("after deleting %s, terminals.watch for that chat began with %+v; want empty", chatID, filtered.Terminals)
	}

	caughtUp := func(j *nytetest.JSON) bool { return j.Decode[terminals.Cursor]("cursor") >= listed.Cursor }
	global.Until(caughtUp).Count("terminals", 1).Equals("terminals.0.id", term).Missing("terminals.0.chat").Missing("terminals.0.exit")
	byChat.Until(caughtUp).Count("terminals", 0).Missing("removed").Missing("snapshot")
	r.Call("terminals.stop", params{"id": term}).AssertOK()
}

func TestAServerStartedAgainListsWhatTheLastOneRan(t *testing.T) {
	t.Parallel()

	path := storetest.Database(t)
	first := serve(t, recordsAt(t, path))
	exited, running := newID(), newID()

	first.Call("terminals.start", params{"id": exited, "folder": t.TempDir(), "command": "exit 3", "chat": chat.String(), "columns": 80, "rows": 24}).AssertOK()
	watch(first).seen(t, "the exit", exited, ^terminals.Cursor(0), func(listed terminals.Terminal, _ bool) bool { return listed.Exit != nil })
	first.Call("terminals.start", params{"id": running, "folder": t.TempDir(), "command": "cat", "chat": chat.String(), "columns": 80, "rows": 24}).AssertOK()

	restarted := crash(t, path)
	second := serve(t, restarted)
	listed := map[string]terminals.Terminal{}

	for _, term := range second.First("terminals.watch", params{"chat": chat.String()}).Decode[terminals.Listed]("").Terminals {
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

	if again := serve(t, restarted).First("terminals.watch", params{}).Decode[terminals.Listed](""); len(again.Terminals) != 1 || again.Terminals[0].ID.String() != running {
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

	path := storetest.Database(t)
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

	for _, term := range second.First("terminals.watch", params{}).Decode[terminals.Listed]("").Terminals {
		listed[term.ID.String()] = term
	}

	if got := listed[agent]; got.Exit != nil || got.Command != "" || got.Chat == nil || *got.Chat != chat || !slices.Equal(got.Resume, []string{"claude", "--resume", session}) {
		t.Errorf("the agent's terminal after the restart is %+v; want it running a shell again in its chat, resuming %s", got, session)
	}

	second.Call("terminals.read", params{"id": agent, "after": 0}).AssertCode(api.CodeBadRequest)

	if got := listed[plain]; got.Exit == nil || got.Exit.Code != nil {
		t.Errorf("the terminal whose agent named no session is %+v after the restart; want it lost", got.Exit)
	}

	second.Call("terminals.write", params{"id": agent, "data": "typed while the shell starts"}).AssertOK()
	watch(second).seen(t, "the agent resumed", agent, ^terminals.Cursor(0), func(listed terminals.Terminal, _ bool) bool {
		if listed.Resume == nil {
			t.Fatal("the terminal forgot its agent's session before its shell had started the agent; a crash then would lose it")
		}
		return listed.Busy
	})

	resuming := []byte("agent in " + folder + ": claude --resume " + session)
	resumed := connect(t, second, agent, "phone", "iPhone", listed[agent].Epoch, 0)
	resumed.until("the agent resumed", func() bool { return bytes.Contains(resumed.out, resuming) })

	if stale := second.Call("terminals.read", params{"id": agent, "after": 1, "epoch": held.Epoch}).Decode[terminals.Output](""); held.Offset < 2 || !stale.Reset || stale.Epoch == held.Epoch || !strings.Contains(stale.Data, string(resuming)) {
		t.Errorf("an offset from the agent's earlier process read %+v after the relaunch, want a reset to the new process's output", stale)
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

	for _, term := range serve(t, recorded).First("terminals.watch", params{}).Decode[terminals.Listed]("").Terminals {
		found[term.ID.String()] = term
	}

	return found
}

func TestATerminalReadsExitedOnlyOnceItsExitIsRecorded(t *testing.T) {
	t.Parallel()

	recorded := records(t)
	r, terms := serveTerms(t, recorded)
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

	for _, size := range [][2]uint16{{0, 24}, {80, 0}} {
		v := connect(t, r, term, "phone", "iPhone", 0, -1)
		v.ask(size[0], size[1], 1)

		for {
			if _, err := v.conn.Read(); err != nil {
				if !strings.Contains(err.Error(), "a SIZE of") {
					t.Errorf("a SIZE of %v ended the lane with %v, want it refused", size, err)
				}

				break
			}
		}
	}

	r.Call("terminals.start", params{"id": newID(), "folder": t.TempDir(), "columns": 0, "rows": 24}).AssertCode(api.CodeBadRequest)

	if listed := r.First("terminals.watch", params{}).Decode[terminals.Listed]("").Terminals; len(listed) != 1 || listed[0].Columns != 80 || listed[0].Rows != 24 {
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

func screenOf(t *testing.T, snapshot []byte, data string) string {
	t.Helper()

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

	screen.VTWrite([]byte(data))

	formatter, err := libghostty.NewFormatter(screen, libghostty.WithFormatterFormat(libghostty.FormatterFormatPlain), libghostty.WithFormatterTrim(true))
	if err != nil {
		t.Fatal(err)
	}

	text, err := formatter.FormatString()
	if err != nil {
		t.Fatal(err)
	}

	return text
}

func printedUpTo(t *testing.T, r *nytetest.Client, term string, end int64) {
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
}

func TestAResetNeverSplitsACharacter(t *testing.T) {
	t.Parallel()

	r := start(t)
	term := newID()

	r.Call("terminals.start", params{"id": term, "folder": t.TempDir(), "command": `stty -echo; printf 'A\342'; read line; printf '\202\254'; read line`, "columns": 80, "rows": 24}).AssertOK()
	printedUpTo(t, r, term, 1)

	read := r.Call("terminals.read", params{"id": term}).Decode[terminals.Output]("")
	if !read.Reset || read.Data != "A" || read.Offset != 1 {
		t.Fatalf("with half a character printed, a read gave %+v; want A up to 1, before the character", read)
	}

	v := connect(t, r, term, "phone", "iPhone", 0, -1)
	if v.next() != 0x10 || v.at != 1 {
		t.Fatalf("with half a character printed, a fresh lane began at %d; want a snapshot at 1, before the character", v.at)
	}

	r.Call("terminals.write", params{"id": term, "data": "\r"}).AssertOK()
	v.until("the rest of the character", func() bool { return bytes.Contains(v.out, []byte("€")) })

	if rest := r.Call("terminals.read", params{"id": term, "after": read.Offset, "epoch": read.Epoch}).Decode[terminals.Output](""); !strings.HasPrefix(rest.Data, "€") {
		t.Errorf("a read after the half character gave %q, want it to start with the whole character", rest.Data)
	}

	fresh := connect(t, r, term, "studio", "Studio", 0, -1)
	fresh.next()

	if got, want := screenOf(t, v.snapshot, string(v.out)), screenOf(t, fresh.snapshot, ""); got != want || !strings.HasPrefix(got, "A€") {
		t.Errorf("the snapshot with what followed shows %q, and a fresh snapshot %q; want both to start A€", got, want)
	}
}

func TestALongUnfinishedSequenceStillGivesAScreen(t *testing.T) {
	t.Parallel()

	r := start(t)
	clipboard, flood := newID(), newID()

	r.Call("terminals.start", params{"id": clipboard, "folder": t.TempDir(), "command": `printf 'top\033]52;c;'; head -c 90000 /dev/zero | tr '\0' A; read line; printf '\007'; read line`, "columns": 80, "rows": 24}).AssertOK()
	printedUpTo(t, r, clipboard, 90000)

	if v := connect(t, r, clipboard, "phone", "iPhone", 0, -1); v.next() != 0x10 || !strings.HasPrefix(screenOf(t, v.snapshot, ""), "top") {
		t.Errorf("in a 90 KB clipboard sequence, a fresh lane began with a snapshot of %d bytes; want the screen", len(v.snapshot))
	}

	r.Call("terminals.start", params{"id": flood, "folder": t.TempDir(), "command": `printf 'top\033]52;c;'; head -c 2200000 /dev/zero | tr '\0' A; read line; printf '\007'; read line`, "columns": 80, "rows": 24}).AssertOK()
	printedUpTo(t, r, flood, 2200000)

	v := connect(t, r, flood, "phone", "iPhone", 0, -1)
	r.Call("terminals.write", params{"id": flood, "data": "\r"}).AssertOK()

	if ended := int64(len("top\033]52;c;") + 2200000 + 1); v.next() != 0x10 || v.at < ended || !strings.HasPrefix(screenOf(t, v.snapshot, ""), "top") {
		t.Errorf("in a 2.2 MB clipboard sequence, a fresh lane began with a snapshot at %d; want one once the sequence ended at %d, showing the screen", v.at, ended)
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

	path := storetest.Database(t)
	first := serve(t, recordsAt(t, path))
	term := newID()
	made := pipes(t, "daemon")

	first.Call("terminals.start", params{"id": term, "folder": t.TempDir(), "columns": 80, "rows": 24}).AssertOK()
	first.Call("terminals.write", params{"id": term, "data": daemon + "='" + made[0] + "' '" + os.Args[0] + "'\r"}).AssertOK()

	left := holding(t, made[0])

	serve(t, crash(t, path))

	released(t, left, "a process the lost terminal left in a session of its own")
}

func TestAStoppingServerSaysWhichTerminalsItHungUp(t *testing.T) {
	t.Parallel()

	recorded := records(t)
	r, terms := serveTerms(t, recorded)
	shell, command, quit := newID(), newID(), newID()

	r.Call("terminals.start", params{"id": shell, "folder": t.TempDir(), "columns": 80, "rows": 24}).AssertOK()
	r.Call("terminals.start", params{"id": command, "folder": t.TempDir(), "command": "sleep 60", "columns": 80, "rows": 24}).AssertOK()
	r.Call("terminals.start", params{"id": quit, "folder": t.TempDir(), "columns": 80, "rows": 24}).AssertOK()
	r.Call("terminals.write", params{"id": quit, "data": "exit\r"}).AssertOK()
	watch(r).seen(t, "the shell that quit", quit, ^terminals.Cursor(0), func(listed terminals.Terminal, _ bool) bool { return listed.Exit != nil })

	if err := terms.Close(); err != nil {
		t.Fatal(err)
	}

	listed := recovered(t, recorded)
	for _, term := range []string{shell, command} {
		if got := listed[term].Exit; got == nil || got.Code != nil {
			t.Errorf("terminal %s, which the server hung up, has exit %+v after a restart, want one with no code", term, got)
		}
	}
	if got := listed[quit].Exit; got == nil || got.Code == nil {
		t.Errorf("the shell that quit has exit %+v after a restart, want its code", got)
	}
}

func TestStartInAMissingFolder(t *testing.T) {
	t.Parallel()

	gone := filepath.Join(t.TempDir(), "gone")
	refused := start(t).Call("terminals.start", params{"id": newID(), "folder": gone, "columns": 80, "rows": 24}).AssertCode(api.CodeNotFound).Err()

	if want := "The folder " + gone + " isn't there"; refused.Message != want {
		t.Errorf("the start was refused with %q, want %q", refused.Message, want)
	}
}
