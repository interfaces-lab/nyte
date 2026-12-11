package app_test

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"log/slog"
	"os"
	"path/filepath"
	"testing"
	"time"
	"uuid"

	"github.com/interfaces-lab/nyte/server/app"
	"github.com/interfaces-lab/nyte/server/client"
	"github.com/interfaces-lab/nyte/server/connections"
	"github.com/interfaces-lab/nyte/server/gittest"
)

type lifetime struct {
	rig
	stop func()
}

func boot(t *testing.T, database, sockets string) lifetime {
	t.Helper()

	server, err := app.New(t.Context(), app.Options{Version: "test", Build: "test", Database: database, Workspace: t.TempDir(), Stop: func() {}})
	if err != nil {
		t.Fatal(err)
	}

	log := slog.New(slog.NewTextHandler(t.Output(), &slog.HandlerOptions{Level: slog.LevelWarn}))
	ownerSocket, engineSocket := filepath.Join(sockets, "o"), filepath.Join(sockets, "e")
	serving, stopServing := context.WithCancel(context.Background())
	served := make(chan error, 1)

	go func() {
		served <- connections.Serve(serving, server.API, log,
			connections.Socket{Path: ownerSocket, Admit: connections.Owner},
			connections.Socket{Path: engineSocket, Admit: connections.Engine})
	}()

	stopped := false
	stop := func() {
		if stopped {
			return
		}

		stopped = true
		stopServing()

		if stopErr := errors.Join(<-served, server.Close()); stopErr != nil {
			t.Errorf("the server stopped with %v", stopErr)
		}
	}

	t.Cleanup(stop)

	dial := func(socket string) *client.Client {
		deadline := time.Now().Add(10 * time.Second)

		for {
			c, dialErr := client.Dial(t.Context(), socket)
			if dialErr == nil {
				t.Cleanup(func() { _ = c.Close() })

				return c
			}

			if time.Now().After(deadline) {
				t.Fatalf("the server never listened on %s: %v", socket, dialErr)
			}

			time.Sleep(time.Millisecond)
		}
	}

	return lifetime{socket: ownerSocket, owner: dial(ownerSocket), engine: dial(engineSocket), stop: stop}
}

type runRead struct {
	Runs []struct {
		ID     string `json:"id"`
		Status string `json:"status"`
		Error  string `json:"error"`
	} `json:"runs"`
}

func stoppedWhile(t *testing.T, folder string, during func(r rig, run string)) (lifetime, string, claimEvent) {
	t.Helper()

	sockets, err := os.MkdirTemp("/tmp", "nr-") //nolint:usetesting // t.TempDir is too long for a Unix socket path.
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = os.RemoveAll(sockets) })

	database := filepath.Join(t.TempDir(), "nyte.db")
	first := boot(t, database, sockets)
	claimed := first.claims(t)
	chat := "chat_" + uuid.NewV7().String()

	first.must(t, "owner", "chats.create", params{"id": chat, "folder": folder}, nil)

	first.must(t, "owner", "chats.send", params{"chat": chat, "id": "entry_" + uuid.NewV7().String(), "text": "why does the test fail?"}, nil)

	held := next(t, claimed)

	during(first.rig, held.Run.ID)
	first.stop()

	return boot(t, database, sockets), chat, held
}

func TestARunWaitingOnTheModelWhenTheServerStopsIsClaimedAgainWithWhatItSaved(t *testing.T) {
	t.Parallel()

	read := "call_" + uuid.NewV7().String()

	second, chat, held := stoppedWhile(t, "", func(r rig, run string) {
		r.must(t, "engine", "runs.append", params{"run": run, "id": "entry_" + uuid.NewV7().String(), "parts": []params{{"type": "tool_call", "id": read, "name": "shell", "input": params{"command": "echo read"}}}}, nil)
		r.must(t, "engine", "tools.call", params{"run": run, "call": read}, nil)
	})

	run := held.Run.ID

	var after runRead
	second.must(t, "owner", "chats.read", params{"chat": chat}, &after)

	if len(after.Runs) != 1 || after.Runs[0].ID != run || after.Runs[0].Status != "queued" {
		t.Fatalf("after the restart the chat's runs are %+v, want run %s queued again", after.Runs, run)
	}

	var again claimEvent

	if err := second.engine.Stream(t.Context(), "runs.claim", params{"wait": true}, func(event jsontext.Value) error {
		if err := json.Unmarshal(event, &again); err != nil {
			return err
		}

		return second.engine.Call(t.Context(), "runs.finish", params{"run": again.Run.ID}, nil)
	}, nil); err != nil {
		t.Fatalf("claiming after the restart: %v", err)
	}

	if again.Run.ID != run || len(again.History) < 3 {
		t.Errorf("the engine claimed run %s with %d entries, want run %s again with the message, the call and its result", again.Run.ID, len(again.History), run)
	}

	second.must(t, "owner", "chats.read", params{"chat": chat}, &after)

	if after.Runs[0].Status != "completed" {
		t.Errorf("the run claimed again ended %s, want completed", after.Runs[0].Status)
	}
}

func TestARunWithAToolCallOpenWhenTheServerStopsFailsAndIsNotRunAgain(t *testing.T) {
	t.Parallel()

	second, chat, held := stoppedWhile(t, "", func(r rig, run string) {
		r.must(t, "engine", "runs.append", params{"run": run, "id": "entry_" + uuid.NewV7().String(), "parts": []params{{"type": "tool_call", "id": "call_push", "name": "shell", "input": params{"command": "git push"}}}}, nil)
	})

	var after runRead
	second.must(t, "owner", "chats.read", params{"chat": chat}, &after)

	if len(after.Runs) != 1 || after.Runs[0].ID != held.Run.ID || after.Runs[0].Status != "failed" {
		t.Errorf("after the restart the chat's runs are %+v, want run %s failed, since its call may have run", after.Runs, held.Run.ID)
	}

	var none struct {
		Run *struct {
			ID string `json:"id"`
		} `json:"run"`
	}

	second.must(t, "engine", "runs.claim", params{}, &none)

	if none.Run != nil {
		t.Errorf("the engine could claim run %s after the restart, want nothing queued", none.Run.ID)
	}
}

func TestARunThatRanAToolThroughToolsRunFailsAfterARestartAndIsNotRunAgain(t *testing.T) {
	t.Parallel()

	second, chat, held := stoppedWhile(t, t.TempDir(), func(r rig, run string) {
		r.must(t, "engine", "tools.run", params{"run": run, "name": "shell", "input": params{"command": "echo ran"}}, nil)
	})

	var after runRead
	second.must(t, "owner", "chats.read", params{"chat": chat}, &after)

	if len(after.Runs) != 1 || after.Runs[0].ID != held.Run.ID || after.Runs[0].Status != "failed" {
		t.Errorf("after the restart the chat's runs are %+v, want run %s failed, since the command it ran would run again", after.Runs, held.Run.ID)
	}
}

func TestARunClaimedAgainKeepsTheFolderAsItsFirstClaimFoundIt(t *testing.T) {
	t.Parallel()

	repo := gittest.New(t)
	repo.Write("notes.txt", "one\n")
	repo.Commit("base")

	edit := "call_" + uuid.NewV7().String()

	second, _, held := stoppedWhile(t, repo.Dir, func(r rig, run string) {
		r.must(t, "engine", "runs.append", params{"run": run, "id": "entry_" + uuid.NewV7().String(), "parts": []params{{"type": "tool_call", "id": edit, "name": "edit", "input": params{"path": "notes.txt", "old": "one", "new": "two"}}}}, nil)
		r.must(t, "engine", "tools.call", params{"run": run, "call": edit}, nil)
	})

	if held.Run.Before == "" {
		t.Fatal("the first claim took no snapshot of the folder")
	}

	var again claimEvent

	if err := second.engine.Stream(t.Context(), "runs.claim", params{"wait": true}, func(event jsontext.Value) error {
		if err := json.Unmarshal(event, &again); err != nil {
			return err
		}

		return second.engine.Call(t.Context(), "runs.finish", params{"run": again.Run.ID}, nil)
	}, nil); err != nil {
		t.Fatalf("claiming after the restart: %v", err)
	}

	if again.Run.Before != held.Run.Before {
		t.Errorf("the run claimed again starts from %s, want %s, the folder before its first claim, so undoing it undoes the edit made before the restart", again.Run.Before, held.Run.Before)
	}
}
