package models_test

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"log/slog"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
	"uuid"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/app"
	"github.com/interfaces-lab/nyte/server/client"
	"github.com/interfaces-lab/nyte/server/connections"
)

type params = map[string]any

type model struct {
	Provider string `json:"provider"`
	ID       string `json:"id"`
}

type answeredWith struct {
	Run struct {
		ID string `json:"id"`
	} `json:"run"`
	Model    *model `json:"model"`
	Thinking string `json:"thinking"`
}

type rig struct {
	owner   *client.Client
	engine  *client.Client
	another func() *client.Client
	serve   func(client.Answer) *client.Client
}

func start(t *testing.T) rig {
	t.Helper()

	sockets, err := os.MkdirTemp("/tmp", "nm-") //nolint:usetesting // t.TempDir is too long for a Unix socket path.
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

	dialServing := func(socket string, answer client.Answer, services ...string) *client.Client {
		for deadline := time.Now().Add(10 * time.Second); ; time.Sleep(time.Millisecond) {
			c, err := client.DialServing(t.Context(), socket, answer, services...)
			if err == nil {
				t.Cleanup(func() { _ = c.Close() })
				return c
			}
			if time.Now().After(deadline) {
				t.Fatalf("the server never listened on %s: %v", socket, err)
			}
		}
	}

	return rig{
		owner:   dialServing(ownerSocket, nil),
		engine:  dialServing(engineSocket, nil),
		another: func() *client.Client { return dialServing(ownerSocket, nil) },
		serve:   func(answer client.Answer) *client.Client { return dialServing(engineSocket, answer, "models") },
	}
}

func (r rig) call(t *testing.T, method string, input params) {
	t.Helper()
	if err := r.owner.Call(t.Context(), method, input, nil); err != nil {
		t.Fatalf("%s %v: %v", method, input, err)
	}
}

func (r rig) answer(t *testing.T, chat string) answeredWith {
	t.Helper()
	r.call(t, "chats.send", params{"chat": chat, "id": "entry_" + uuid.NewV7().String(), "text": "hello"})

	var with answeredWith
	err := r.engine.Stream(t.Context(), "runs.claim", params{"wait": true}, func(event jsontext.Value) error {
		if err := json.Unmarshal(event, &with); err != nil {
			return err
		}
		return r.engine.Call(t.Context(), "runs.finish", params{"run": with.Run.ID}, nil)
	}, nil)
	if err != nil {
		t.Fatalf("answering the run: %v", err)
	}
	return with
}

func (r rig) chat(t *testing.T, options params) string {
	t.Helper()
	made := "chat_" + uuid.NewV7().String()
	create := params{"id": made}
	maps.Copy(create, options)
	r.call(t, "chats.create", create)
	return made
}

func wantCode(t *testing.T, err error, code api.Code, desc string) {
	t.Helper()
	if refused, ok := errors.AsType[*api.Error](err); !ok || refused.Code != code {
		t.Errorf("%s answered %v, want %s", desc, err, code)
	}
}

func TestARunIsAnsweredWithTheChatsModelOrTheDefault(t *testing.T) {
	t.Parallel()

	r := start(t)
	plain := r.chat(t, nil)

	if with := r.answer(t, plain); with.Model != nil || with.Thinking != "" {
		t.Fatalf("before a default was chosen the claim said %+v, want no model and no thinking level", with)
	}

	var chosen struct {
		Model    *model `json:"model"`
		Thinking string `json:"thinking"`
	}
	wide := model{Provider: "acme", ID: "wide-1"}
	if err := r.owner.Call(t.Context(), "models.set_default", params{"model": wide, "thinking": "high"}, &chosen); err != nil {
		t.Fatal(err)
	}
	if chosen.Model == nil || *chosen.Model != wide || chosen.Thinking != "high" {
		t.Fatalf("models.set_default answered %+v, want %+v thinking high", chosen, wide)
	}
	if with := r.answer(t, plain); with.Model == nil || *with.Model != wide || with.Thinking != "high" {
		t.Errorf("chat without model claimed with %+v, want %+v thinking high", with, wide)
	}

	narrow := model{Provider: "acme", ID: "narrow-1"}
	own := r.chat(t, params{"model": narrow})
	if with := r.answer(t, own); with.Model == nil || *with.Model != narrow || with.Thinking != "high" {
		t.Errorf("chat with own model claimed with %+v, want %+v thinking high", with, narrow)
	}

	r.call(t, "chats.update", params{"chat": own, "thinking": "off", "model": wide})
	if with := r.answer(t, own); with.Model == nil || *with.Model != wide || with.Thinking != "off" {
		t.Errorf("after chats.update claimed with %+v, want %+v thinking off", with, wide)
	}

	var read struct {
		Chat struct {
			Model    *model `json:"model"`
			Thinking string `json:"thinking"`
		} `json:"chat"`
	}
	if err := r.owner.Call(t.Context(), "chats.read", params{"chat": own}, &read); err != nil {
		t.Fatal(err)
	}
	if read.Chat.Model == nil || *read.Chat.Model != wide || read.Chat.Thinking != "off" {
		t.Errorf("chats.read shows %+v, want %+v thinking off", read.Chat, wide)
	}

	wantCode(t, r.owner.Call(t.Context(), "chats.update", params{"chat": own, "thinking": "enormous"}, nil), api.CodeBadRequest, "unknown thinking level")
}

type blob struct {
	Value   *string `json:"value"`
	Version string  `json:"version"`
}

func TestOnlyTheEngineReadsABlobAndAStaleWriteIsRefused(t *testing.T) {
	t.Parallel()

	r := start(t)
	read := func() blob {
		var got blob
		if err := r.engine.Call(t.Context(), "blobs.read", params{"name": "accounts"}, &got); err != nil {
			t.Fatal(err)
		}
		return got
	}
	write := func(input params) (string, error) {
		var wrote struct {
			Version string `json:"version"`
		}
		input["name"] = "accounts"
		return wrote.Version, r.engine.Call(t.Context(), "blobs.write", input, &wrote)
	}

	if got := read(); got.Value != nil || got.Version != "" {
		t.Fatalf("unwritten blob read as %+v", got)
	}

	first, err := write(params{"value": "one", "expect": "absent"})
	if err != nil {
		t.Fatal(err)
	}
	if got := read(); got.Value == nil || *got.Value != "one" || got.Version != first {
		t.Fatalf("after first write read %+v, want one at %s", got, first)
	}

	second, err := write(params{"value": "two", "expect": first})
	if err != nil || second == first {
		t.Fatalf("writing over %s answered %q, %v", first, second, err)
	}

	for _, stale := range []string{first, "absent"} {
		_, err := write(params{"value": "late", "expect": stale})
		wantCode(t, err, api.CodeConflict, "stale write expecting "+stale)
	}
	if got := read(); got.Value == nil || *got.Value != "two" {
		t.Errorf("after refused writes read %+v, want two", got)
	}

	for _, method := range []string{"blobs.read", "blobs.write"} {
		wantCode(t, r.owner.Call(t.Context(), method, params{"name": "accounts"}, nil), api.CodeDenied, "owner calling "+method)
	}

	if _, err := write(params{"expect": second}); err != nil {
		t.Fatal(err)
	}
	if got := read(); got.Value != nil {
		t.Errorf("after removal read %+v", got)
	}
}

type step struct {
	Type   string `json:"type"`
	URL    string `json:"url"`
	Code   string `json:"code"`
	Secret bool   `json:"secret"`
}

func publishAcme(ctx context.Context, engine *client.Client, extra params) error {
	provider := params{
		"id": "acme", "name": "Acme", "configured": false,
		"sign_in":  []params{{"method": "oauth", "name": "Acme account"}},
		"accounts": []params{},
		"models":   []params{{"id": "wide-1", "name": "Wide", "context_window": 1000, "max_tokens": 100}},
	}
	maps.Copy(provider, extra)
	return engine.Call(ctx, "engine.publish", params{"providers": []params{provider}}, nil)
}

func signsInWithACode(t *testing.T, r rig) {
	t.Helper()
	if err := publishAcme(t.Context(), r.engine, nil); err != nil {
		t.Fatal(err)
	}

	answered := make(chan struct{})
	r.serve(func(ctx context.Context, method string, input jsontext.Value, emit func(any) error) (any, error) {
		switch method {
		case "accounts.login":
			for _, shown := range []params{
				{"type": "open", "url": "https://acme.test/device", "code": "WXYZ-1234"},
				{"type": "waiting"},
				{"type": "paste", "message": "Paste what the page shows", "secret": true},
			} {
				if err := emit(shown); err != nil {
					return nil, err
				}
			}
			select {
			case <-answered:
				return params{}, nil
			case <-ctx.Done():
				return nil, ctx.Err()
			}
		case "accounts.answer":
			var asked struct {
				Value string `json:"value"`
			}
			if err := json.Unmarshal(input, &asked); err != nil {
				return nil, err
			}
			if asked.Value != "the-secret" {
				return nil, &api.Error{Code: api.CodeBadRequest, Message: "that isn't what the page shows"}
			}
			if err := publishAcme(t.Context(), r.engine, params{"configured": true}); err != nil {
				return nil, err
			}
			close(answered)
			return params{}, nil
		default:
			return nil, &api.Error{Code: api.CodeNotFound, Message: "this engine doesn't do " + method}
		}
	})
}

func stream[T any](ctx context.Context, c *client.Client, method string, input params, on func(T) error) error {
	return c.Stream(ctx, method, input, func(event jsontext.Value) error {
		var item T
		if err := json.Unmarshal(event, &item); err != nil {
			return err
		}
		return on(item)
	}, nil)
}

func connected(t *testing.T, r rig) {
	t.Helper()
	ctx, stop := context.WithCancel(t.Context())
	defer stop()

	type status struct {
		Connected bool `json:"connected"`
	}
	err := stream(ctx, r.owner, "models.watch", params{}, func(v status) error {
		if v.Connected {
			stop()
		}
		return nil
	})
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("models.watch ended with %v before an engine was connected", err)
	}
}

var errPhoneAway = errors.New("the phone went away")

func TestASignInOutlivesTheConnectionThatStartedIt(t *testing.T) {
	t.Parallel()

	r := start(t)
	signsInWithACode(t, r)
	connected(t, r)

	login := params{"id": "login-1", "provider": "acme", "method": "oauth", "browser": "elsewhere"}
	phone := r.another()

	var before []step
	err := stream(t.Context(), phone, "accounts.login", login, func(shown step) error {
		before = append(before, shown)
		if shown.Type == "waiting" {
			return errors.Join(phone.Close(), errPhoneAway)
		}
		return nil
	})
	if !errors.Is(err, errPhoneAway) || len(before) != 2 || before[0].Code != "WXYZ-1234" {
		t.Fatalf("first connection saw %+v (%v), want code, waiting, then disconnect", before, err)
	}

	back := r.another()
	var after []string
	err = stream(t.Context(), back, "accounts.login", login, func(shown step) error {
		after = append(after, shown.Type)
		if shown.Type == "paste" {
			return back.Call(t.Context(), "accounts.answer", params{"id": "login-1", "value": "the-secret"}, nil)
		}
		return nil
	})
	if want := []string{"open", "waiting", "paste", "done"}; err != nil || !slices.Equal(after, want) {
		t.Fatalf("reattached connection saw %q (%v), want %q", after, err, want)
	}

	var view jsontext.Value
	if err := r.owner.Call(t.Context(), "models.list", params{}, &view); err != nil {
		t.Fatal(err)
	}
	if shown := string(view); !strings.Contains(shown, `"configured":true`) || strings.Contains(shown, "the-secret") {
		t.Errorf("models.list answered %s, want configured without secret", shown)
	}
}

func TestTheOwnersChoicesShowOnModelsWatch(t *testing.T) {
	t.Parallel()

	r := start(t)

	type listing struct {
		Model   model `json:"model"`
		Hidden  bool  `json:"hidden"`
		Starred bool  `json:"starred"`
	}
	type view struct {
		Connected bool `json:"connected"`
		Default   struct {
			Model *model `json:"model"`
		} `json:"default"`
		Listings []listing `json:"listings"`
	}

	views := make(chan view, 8)
	go func() {
		_ = stream(t.Context(), r.owner, "models.watch", params{}, func(got view) error {
			views <- got
			return nil
		})
	}()

	if first := <-views; first.Connected || first.Default.Model != nil || len(first.Listings) != 0 {
		t.Fatalf("initial models.watch sent %+v", first)
	}

	wide := model{Provider: "acme", ID: "wide-1"}
	r.call(t, "models.set_default", params{"model": wide})
	if chosen := <-views; chosen.Default.Model == nil || *chosen.Default.Model != wide {
		t.Errorf("after models.set_default got %+v, want %+v", chosen, wide)
	}

	r.call(t, "models.set_listing", params{"model": wide, "starred": true})
	var listed view
	if err := r.owner.Call(t.Context(), "models.list", params{}, &listed); err != nil || !slices.Equal(listed.Listings, []listing{{Model: wide, Starred: true}}) {
		t.Errorf("after starring models.list answered %+v, %v", listed.Listings, err)
	}

	narrow := model{Provider: "acme", ID: "narrow-1"}
	r.call(t, "models.set_default", params{"model": narrow})
	if next := <-views; next.Default.Model == nil || *next.Default.Model != narrow {
		t.Errorf("after starring + set_default got %+v, want %+v with no listing event", next, narrow)
	}

	wantCode(t, r.owner.Call(t.Context(), "models.refresh", params{}, nil), api.CodeConflict, "models.refresh with no engine")

	signsInWithACode(t, r)
	for got := range views {
		if got.Connected {
			break
		}
	}

	wantCode(t, r.owner.Call(t.Context(), "models.set_default", params{"model": model{Provider: "acme", ID: "gone-1"}}, nil), api.CodeBadRequest, "unoffered model")
}
