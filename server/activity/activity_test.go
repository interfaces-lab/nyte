package activity_test

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/app"
	"github.com/interfaces-lab/nyte/server/client"
	"github.com/interfaces-lab/nyte/server/connections"
)

type params = map[string]any

type record struct {
	ID      string   `json:"id"`
	App     string   `json:"app"`
	State   string   `json:"state"`
	Kind    string   `json:"kind"`
	Title   string   `json:"title"`
	Actions []action `json:"actions"`
}

type action struct {
	ID    string `json:"id"`
	Label string `json:"label"`
}

type act struct {
	Action string `json:"action"`
	Text   string `json:"text"`
}

type rig struct {
	t      *testing.T
	owner  *client.Client
	engine func() *client.Client
	seen   chan []record
	gone   chan error
}

func start(t *testing.T) *rig {
	t.Helper()

	sockets, err := os.MkdirTemp("/tmp", "na-") //nolint:usetesting // t.TempDir is too long for a Unix socket path.
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = os.RemoveAll(sockets) })

	server, err := app.New(t.Context(), app.Options{Version: "test", Build: "test", Database: filepath.Join(t.TempDir(), "nyte.db"), Workspace: t.TempDir(), Stop: func() {}})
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

	t.Cleanup(func() {
		stopServing()

		if err := errors.Join(<-served, server.Close()); err != nil {
			t.Errorf("the server stopped with %v", err)
		}
	})

	dial := func(socket string) *client.Client {
		deadline := time.Now().Add(10 * time.Second)

		for {
			c, err := client.Dial(t.Context(), socket)
			if err == nil {
				t.Cleanup(func() { _ = c.Close() })

				return c
			}

			if time.Now().After(deadline) {
				t.Fatalf("the server never listened on %s: %v", socket, err)
			}

			time.Sleep(time.Millisecond)
		}
	}

	r := &rig{t: t, owner: dial(ownerSocket), engine: func() *client.Client { return dial(engineSocket) }, seen: make(chan []record, 64), gone: make(chan error, 1)}

	go func() {
		r.gone <- r.owner.Stream(t.Context(), "activity.watch", params{}, func(event jsontext.Value) error {
			var listed struct {
				Records []record `json:"records"`
			}

			if err := json.Unmarshal(event, &listed); err != nil {
				return err
			}

			r.seen <- listed.Records

			return nil
		}, nil)
	}()

	return r
}

func (r *rig) until(what string, holds func([]record) bool) []record {
	r.t.Helper()

	for {
		select {
		case records := <-r.seen:
			if holds(records) {
				return records
			}
		case err := <-r.gone:
			r.t.Fatalf("activity.watch ended with %v before it showed %s", err, what)
		case <-r.t.Context().Done():
			r.t.Fatalf("activity.watch never showed %s", what)
		}
	}
}

type holding struct {
	acts   chan act
	done   chan error
	cancel context.CancelFunc
}

func notify(t *testing.T, engine *client.Client, given params) *holding {
	t.Helper()

	ctx, cancel := context.WithCancel(t.Context())
	h := &holding{acts: make(chan act, 8), done: make(chan error, 1), cancel: cancel}

	go func() {
		h.done <- engine.Stream(ctx, "activity.notify", given, func(event jsontext.Value) error {
			var got act
			if err := json.Unmarshal(event, &got); err != nil {
				return err
			}

			h.acts <- got

			return nil
		}, nil)
	}()

	return h
}

func (h *holding) stop(t *testing.T) {
	t.Helper()

	h.cancel()

	if err := <-h.done; !errors.Is(err, context.Canceled) {
		t.Errorf("activity.notify ended with %v once its call was canceled, want canceled", err)
	}
}

func code(err error) api.Code {
	if refused, ok := errors.AsType[*api.Error](err); ok {
		return refused.Code
	}

	return ""
}

func shows(id string) func([]record) bool {
	return func(records []record) bool {
		return slices.ContainsFunc(records, func(r record) bool { return r.ID == id })
	}
}

func lacks(id string) func([]record) bool {
	return func(records []record) bool { return !shows(id)(records) }
}

var approval = params{
	"id": "mcp/github", "app": "mcp", "state": "blocked", "kind": "permission", "title": "Use github's tools?",
	"actions": []params{{"id": "allow", "label": "Allow"}, {"id": "deny", "label": "Deny"}},
}

func TestABlockedRecordTakesOneActAndItGoesOnlyToItsHolder(t *testing.T) {
	t.Parallel()

	r := start(t)
	held := notify(t, r.engine(), approval)

	shown := r.until("the record", shows("mcp/github"))
	if got := shown[0]; got.App != "mcp" || got.State != "blocked" || got.Kind != "permission" || len(got.Actions) != 2 {
		t.Errorf("the owner sees %+v, want the blocked permission record with its two actions", got)
	}

	if err := r.owner.Call(t.Context(), "activity.act", params{"id": "mcp/github", "action": "allow"}, nil); err != nil {
		t.Fatalf("activity.act was refused: %v", err)
	}

	if got := <-held.acts; got != (act{Action: "allow"}) {
		t.Errorf("the holder got %+v, want the action allow", got)
	}

	r.until("the record gone once acted on", lacks("mcp/github"))

	if err := r.owner.Call(t.Context(), "activity.act", params{"id": "mcp/github", "action": "deny"}, nil); code(err) != api.CodeNotFound {
		t.Errorf("acting on the record again answered %v, want not_found", err)
	}
}

func TestAnActTheRecordDoesntOfferIsRefusedAndTheRecordKeepsWaiting(t *testing.T) {
	t.Parallel()

	r := start(t)
	held := notify(t, r.engine(), approval)
	question := notify(t, r.engine(), params{"id": "ask/1", "app": "agent", "state": "blocked", "kind": "question", "title": "Which branch?"})

	r.until("both records", func(records []record) bool { return shows("mcp/github")(records) && shows("ask/1")(records) })

	for _, c := range []struct {
		name  string
		given params
	}{
		{"an action it doesn't offer", params{"id": "mcp/github", "action": "maybe"}},
		{"text for a record with actions", params{"id": "mcp/github", "text": "yes"}},
		{"nothing at all", params{"id": "mcp/github"}},
		{"an action for a record that takes text", params{"id": "ask/1", "action": "allow"}},
	} {
		if err := r.owner.Call(t.Context(), "activity.act", c.given, nil); code(err) != api.CodeBadRequest {
			t.Errorf("%s answered %v, want bad_request", c.name, err)
		}
	}

	if err := r.owner.Call(t.Context(), "activity.act", params{"id": "ask/1", "text": "main"}, nil); err != nil {
		t.Fatalf("answering the question with text was refused: %v", err)
	}

	if got := <-question.acts; got != (act{Text: "main"}) {
		t.Errorf("the question's holder got %+v, want the text main", got)
	}

	select {
	case got := <-held.acts:
		t.Errorf("the permission's holder got %+v, though every act on it was refused", got)
	default:
	}

	r.until("the permission still waiting and the question gone", func(records []record) bool {
		return shows("mcp/github")(records) && lacks("ask/1")(records)
	})
}

func TestARecordGoesWithItsHolderUnlessItIsDoneOrFailed(t *testing.T) {
	t.Parallel()

	r := start(t)
	engine := r.engine()
	working := notify(t, engine, params{"id": "job/1", "app": "job", "state": "working", "actions": []params{{"id": "stop", "label": "Stop"}}})
	finished := notify(t, engine, params{"id": "job/2", "app": "job", "state": "done", "msg": "exited with code 0"})

	r.until("both jobs", func(records []record) bool { return shows("job/1")(records) && shows("job/2")(records) })

	working.stop(t)
	finished.stop(t)

	r.until("the working job gone and the done one kept", func(records []record) bool {
		return lacks("job/1")(records) && shows("job/2")(records)
	})

	if err := r.owner.Call(t.Context(), "activity.act", params{"id": "job/2", "text": "ok"}, nil); code(err) != api.CodeConflict {
		t.Errorf("acting on a record nothing holds answered %v, want conflict", err)
	}
}

func TestNotifyingAgainReplacesTheRecordAndOnlyItsConnectionMay(t *testing.T) {
	t.Parallel()

	r := start(t)
	engine := r.engine()
	first := notify(t, engine, params{"id": "mcp/github", "app": "mcp", "state": "working", "title": "Connecting"})

	r.until("the first record", shows("mcp/github"))

	if err := r.engine().Call(t.Context(), "activity.notify", params{"id": "mcp/github", "app": "mcp", "state": "error"}, nil); code(err) != api.CodeConflict {
		t.Errorf("another connection notifying the same id answered %v, want conflict", err)
	}

	second := notify(t, engine, params{"id": "mcp/github", "app": "mcp", "state": "idle", "title": "Connected"})

	if err := <-first.done; err != nil {
		t.Errorf("the replaced call answered %v, want it to end without an error", err)
	}

	r.until("the record replaced whole", func(records []record) bool {
		return len(records) == 1 && records[0].State == "idle" && records[0].Title == "Connected"
	})

	second.stop(t)

	r.until("the record gone with its last holder", lacks("mcp/github"))
}
