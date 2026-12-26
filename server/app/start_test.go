package app_test

import (
	"context"
	"log/slog"
	"os"
	"path/filepath"
	"testing"

	"github.com/interfaces-lab/nyte/server/app"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
)

// cancels is a log that ends a start at the first thing it is told.
type cancels struct {
	slog.Handler

	cancel context.CancelFunc
}

func (c cancels) Handle(context.Context, slog.Record) error {
	c.cancel()
	return nil
}

func TestAStartThatEndsHalfwayLeavesTheUnsavedTextForTheNext(t *testing.T) {
	t.Parallel()

	r := nytetest.New(t)
	folder := t.TempDir()
	unsaved(t, r, folder, "notes.txt")
	version := r.Owner().Call("documents.read", params{"folder": folder, "path": "notes.txt"}).JSON().Equals("dirty", true).Decode[string]("text")
	r.Close()

	// A text that can't be read is told as the others are put back, and a
	// SIGTERM at that moment cancels the start.
	broken := filepath.Join(r.Home(), "workspace", "unsaved", "broken.json")
	if err := os.WriteFile(broken, []byte("{"), 0o600); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	in := func(name string) string { return filepath.Join(r.Home(), name) }
	started, err := app.New(ctx, app.Options{
		Database: in("nyte.db"), Workspace: in("workspace"), Attachments: in("attachments"), Moves: in("moves"),
		Secrets: in("secrets"), Tailscale: in("tailscale"), Profiles: in("profiles"), Home: r.UserHome(), Name: "Test Mac",
		Log: slog.New(cancels{slog.DiscardHandler, cancel}), Stop: func() {},
	})
	if err == nil {
		_ = started.Close()
		t.Fatal("a start that was canceled halfway succeeded")
	}

	r.Restart()
	r.Owner().Call("documents.read", params{"folder": folder, "path": "notes.txt"}).JSON().Equals("text", version).Equals("dirty", true)
}
