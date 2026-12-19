package app_test

import (
	"fmt"
	"maps"
	"runtime/pprof"
	"strings"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/internal/gittest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/store"
)

func TestTheServerSaysWhatItHoldsAndTheBudgetsItKeepsTo(t *testing.T) {
	t.Parallel()

	r := nytetest.New(t)
	held := r.Owner().Call("server.memory", nil).Decode[struct {
		Footprint   int64 `json:"footprint"`
		Budget      int64 `json:"budget"`
		GoHeap      int64 `json:"go_heap"`
		GoHeld      int64 `json:"go_held"`
		SQLite      int64 `json:"sqlite"`
		SQLitePeak  int64 `json:"sqlite_peak"`
		SQLiteLimit int64 `json:"sqlite_limit"`
		Connections int   `json:"connections"`
	}]("")

	// The footprint isn't compared with the heap: macOS leaves pages it
	// compressed out of it, so a heap can be bigger.
	if held.Footprint <= 0 || held.GoHeld < held.GoHeap || held.GoHeap <= 0 {
		t.Errorf("the server says its footprint is %d, its Go heap %d and what Go holds %d; want a footprint, and a heap in use that Go holds", held.Footprint, held.GoHeap, held.GoHeld)
	}
	if held.SQLite <= 0 || held.SQLitePeak < held.SQLite || held.SQLiteLimit != store.SQLiteBudget {
		t.Errorf("the server says SQLite holds %d, peaked at %d and keeps to %d; want what it holds, no more than its peak, and store.SQLiteBudget, %d", held.SQLite, held.SQLitePeak, held.SQLiteLimit, store.SQLiteBudget)
	}
	if held.Connections < 2 || held.Budget <= held.SQLiteLimit {
		t.Errorf("the server says it has %d connections open and a budget of %d; want the writer and a reader at least, and more than SQLite's budget", held.Connections, held.Budget)
	}
}

// running is what server.memory says the server runs for its clients.
type running struct {
	Goroutines  int            `json:"goroutines"`
	Calls       map[string]int `json:"calls"`
	Subscribers map[string]int `json:"subscribers"`
}

// TestAClientThatDropsItsConnectionLeavesNothingBehind is a client that
// follows everything a window shows, then drops its connection without
// canceling a call, again and again, as one that reconnects every 30
// seconds for hours does.
func TestAClientThatDropsItsConnectionLeavesNothingBehind(t *testing.T) {
	t.Parallel()

	r := nytetest.New(t)
	repo := gittest.New(t)
	chat := nytetest.NewID("chat")
	r.Owner().Call("chats.create", params{"id": chat, "folder": repo.Dir}).AssertOK()
	turn := nytetest.NewID("entry")
	r.Owner().Call("chats.send", params{"chat": chat, "id": turn, "text": "hi"}).AssertOK()

	// The workspace keeps watching a folder for five minutes after its last
	// watch ends (idleFor in workspace/workspace.go), so the count to come
	// back to is one with the folder followed once.
	r.Owner().First("files.watch", params{"folder": repo.Dir}).AssertOK()
	r.Owner().First("git.watch", params{"folder": repo.Dir}).AssertOK()

	read := func() running { return r.Owner().Call("server.memory", nil).Decode[running]("") }
	// Wait for the server to end the two reads, which it does on its own
	// time.
	before := read()
	for deadline := time.Now().Add(nytetest.Patience); time.Now().Before(deadline) && len(before.Calls) > 1; before = read() {
		time.Sleep(10 * time.Millisecond)
	}

	watches := []struct {
		method string
		params params
	}{
		{"server.watch", nil},
		{"chats.watch", nil},
		{"activity.watch", nil},
		{"models.watch", nil},
		{"settings.watch", nil},
		{"desks.watch", nil},
		{"workspaces.watch", nil},
		{"terminals.watch", nil},
		{"mcp.watch", nil},
		{"ports.watch", nil},
		{"server.tailscale.watch", nil},
		{"server.pairing.watch", nil},
		{"turns.watch", params{"chat": chat}},
		{"work.watch", params{"chat": chat, "turn": turn}},
		{"canvas.watch", params{"chat": chat}},
		{"terminals.watch", params{"chat": chat}},
		{"catalog.watch", params{"folder": repo.Dir}},
		{"git.watch", params{"folder": repo.Dir}},
		{"files.watch", params{"folder": repo.Dir}},
	}
	for range 10 {
		window := r.Owner().Dial()
		for _, w := range watches {
			window.Watch(w.method, w.params).Next()
		}
		if open := read(); open.Calls["chats.watch"] != 1 || open.Subscribers["store.chat"] == 0 || open.Subscribers["workspace.folders"] <= before.Subscribers["workspace.folders"] {
			t.Fatalf("with a window open the server runs the calls %v and keeps %v for watches; want the window's watches among them", open.Calls, open.Subscribers)
		}
		window.Close()
	}

	// The server ends a dropped connection's calls on its own time; wait for
	// it, never past Patience.
	now := read()
	for deadline := time.Now().Add(nytetest.Patience); time.Now().Before(deadline) && (!maps.Equal(now.Calls, before.Calls) || !maps.Equal(now.Subscribers, before.Subscribers) || now.Goroutines > before.Goroutines); now = read() {
		time.Sleep(10 * time.Millisecond)
	}
	if !maps.Equal(now.Calls, before.Calls) {
		t.Errorf("after 10 windows dropped their connections the server still runs the calls %v, where it ran %v before them: a watch went on after its connection ended", leftOver(before.Calls, now.Calls), before.Calls)
	}
	if !maps.Equal(now.Subscribers, before.Subscribers) {
		t.Errorf("after 10 windows dropped their connections the server keeps %v for watches, over what it kept before them, %v: a watch didn't let go of what it subscribed to when it ended. Each kind is counted in memory in app/memory.go", leftOver(before.Subscribers, now.Subscribers), before.Subscribers)
	}
	if now.Goroutines > before.Goroutines {
		var stacks strings.Builder
		_ = pprof.Lookup("goroutine").WriteTo(&stacks, 1)
		t.Errorf("after 10 windows dropped their connections the server runs %d goroutines, where it ran %d before them; the goroutines now:\n%s", now.Goroutines, before.Goroutines, stacks.String())
	}
}

// leftOver names what now has more of than before, by kind.
func leftOver(before, now map[string]int) []string {
	var more []string
	for kind, n := range now {
		if n > before[kind] {
			more = append(more, fmt.Sprintf("%d more %s", n-before[kind], kind))
		}
	}
	return more
}

func TestARemovedTerminalLetsGoOfItsOutput(t *testing.T) {
	t.Parallel()

	r := nytetest.New(t)
	held := func() int { return r.Owner().Call("server.memory", nil).Decode[int]("terminals") }
	before := held()

	terminal := nytetest.NewID("term")
	watched := r.Owner().Watch("terminals.watch", nil)
	r.Owner().Call("terminals.start", params{"id": terminal, "folder": r.UserHome(), "command": "i=0; while [ $i -lt 2000 ]; do echo line $i of what the terminal printed; i=$((i+1)); done", "columns": 80, "rows": 24}).AssertOK()
	watched.Until(func(j *nytetest.JSON) bool {
		for _, listed := range j.Decode[[]struct {
			ID   string    `json:"id"`
			Exit *struct{} `json:"exit"`
		}]("terminals") {
			if listed.ID == terminal && listed.Exit != nil {
				return true
			}
		}
		return false
	})
	if exited := held(); exited != before+1 {
		t.Fatalf("with a terminal exited the server holds %d terminals, where it held %d; want the exited one held until it is removed", exited, before)
	}

	r.Owner().Call("terminals.remove", params{"id": terminal}).AssertOK()
	if removed := held(); removed != before {
		t.Errorf("after terminals.remove the server holds %d terminals, where it held %d before the terminal started: Terminals.remove in terminals/terminals.go has to delete it from t.terminals, with its output", removed, before)
	}
}
