package app_test

import (
	"testing"

	"github.com/interfaces-lab/nyte/server/nytetest"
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
