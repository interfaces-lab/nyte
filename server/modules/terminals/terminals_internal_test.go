//go:build darwin || linux

package terminals

import (
	"slices"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/agentenv"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/internal/storetest"
	"github.com/interfaces-lab/nyte/server/store"
)

func TestALateReportKeepsTheRerunsResumeCommand(t *testing.T) {
	t.Parallel()

	ctx := t.Context()
	db, err := store.Open(ctx, storetest.Database(t))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = db.Close() }()

	terms := New(db, nil, nil, "", agentenv.Env{}, nil)
	name := id.NewTerminal()
	old := &terminal{ID: name}
	terms.terminals[name] = old

	// The old process reports before exiting, but the rerun gets the write lock first.
	terms.mutation.Lock()
	terms.running.Go(func() {
		terms.settle(old, nil, &store.Resume{Argv: []string{"first"}, Dir: "/"})
	})
	queued(t, t.Name()+".func")

	next := &store.Resume{Argv: []string{"second"}, Dir: "/tmp"}
	terms.mu.Lock()
	old.Exit, old.guess = &Exit{}, nil
	terms.terminals[name] = &terminal{ID: name, Resume: next.Argv}
	terms.mu.Unlock()
	err = db.Write(ctx, func(tx *store.Tx) error {
		if err := store.InsertTerminal(ctx, tx, store.Terminal{ID: name, Folder: "/", Columns: 80, Rows: 24, PID: 100, StartedAt: 1}); err != nil {
			return err
		}
		return store.SetTerminalResume(ctx, tx, name, next)
	})
	terms.mutation.Unlock()
	terms.running.Wait()
	if err != nil {
		t.Fatal(err)
	}

	var records []store.Terminal
	if err := db.Write(ctx, func(tx *store.Tx) (err error) {
		records, err = store.RecoverTerminals(ctx, tx)
		return err
	}); err != nil {
		t.Fatal(err)
	}
	if len(records) != 1 || records[0].ID != name {
		t.Fatalf("recovered %+v, want terminal %s", records, name)
	}
	if got := records[0].Resume; got == nil || !slices.Equal(got.Argv, next.Argv) || got.Dir != next.Dir {
		t.Fatalf("recovered resume %+v, want %+v", got, next)
	}
}
