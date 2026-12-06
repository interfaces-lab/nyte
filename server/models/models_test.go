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

// answeredWith is what a claimed run says to answer with.
type answeredWith struct {
	Run struct {
		ID string `json:"id"`
	} `json:"run"`
	Model    *model `json:"model"`
	Thinking string `json:"thinking"`
}

// rig is a server on real sockets, with a client as the owner and one as the
// engine.
type rig struct {
	owner  *client.Client
	engine *client.Client

	// another opens one more connection as the owner, as a second device
	// would.
	another func() *client.Client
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
			connections.Socket{Path: ownerSocket, Caller: func(uint64) api.Caller { return api.Owner{} }},
			connections.Socket{Path: engineSocket, Caller: func(n uint64) api.Caller { return api.Engine{Connection: n} }})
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

	return rig{owner: dial(ownerSocket), engine: dial(engineSocket), another: func() *client.Client { return dial(ownerSocket) }}
}

func (r rig) call(t *testing.T, method string, input params) {
	t.Helper()

	if err := r.owner.Call(t.Context(), method, input, nil); err != nil {
		t.Fatalf("%s %v: %v", method, input, err)
	}
}

// answer sends a message to the chat, plays the engine for the run it
// starts, and returns what the claim said to answer with.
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
		t.Errorf("a chat with no model of its own was claimed with %+v, want the default %+v thinking high", with, wide)
	}

	narrow := model{Provider: "acme", ID: "narrow-1"}
	own := r.chat(t, params{"model": narrow})

	if with := r.answer(t, own); with.Model == nil || *with.Model != narrow || with.Thinking != "high" {
		t.Errorf("a chat with its own model was claimed with %+v, want %+v and the default's thinking", with, narrow)
	}

	r.call(t, "chats.update", params{"chat": own, "thinking": "off", "model": wide})

	if with := r.answer(t, own); with.Model == nil || *with.Model != wide || with.Thinking != "off" {
		t.Errorf("after chats.update the chat was claimed with %+v, want %+v thinking off", with, wide)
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
		t.Errorf("chats.read shows the chat with %+v, want %+v thinking off", read.Chat, wide)
	}

	err := r.owner.Call(t.Context(), "chats.update", params{"chat": own, "thinking": "enormous"}, nil)
	if refused, ok := errors.AsType[*api.Error](err); !ok || refused.Code != api.CodeBadRequest {
		t.Errorf("a thinking level the server doesn't know answered %v, want bad_request", err)
	}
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
		t.Fatalf("a name nothing was written under read as %+v", got)
	}

	first, err := write(params{"value": "one", "expect": "absent"})
	if err != nil {
		t.Fatal(err)
	}

	if got := read(); got.Value == nil || *got.Value != "one" || got.Version != first {
		t.Fatalf("after the first write the blob read as %+v, want one at %s", got, first)
	}

	second, err := write(params{"value": "two", "expect": first})
	if err != nil || second == first {
		t.Fatalf("writing over the version read answered %q, %v, want a new version", second, err)
	}

	for _, stale := range []string{first, "absent"} {
		_, err := write(params{"value": "late", "expect": stale})
		if refused, ok := errors.AsType[*api.Error](err); !ok || refused.Code != api.CodeConflict {
			t.Errorf("a write expecting %s answered %v, want a conflict", stale, err)
		}
	}

	if got := read(); got.Value == nil || *got.Value != "two" {
		t.Errorf("after the refused writes the blob read as %+v, want two", got)
	}

	for _, method := range []string{"blobs.read", "blobs.write"} {
		err := r.owner.Call(t.Context(), method, params{"name": "accounts"}, nil)
		if refused, ok := errors.AsType[*api.Error](err); !ok || refused.Code != api.CodeDenied {
			t.Errorf("the owner calling %s answered %v, want denied", method, err)
		}
	}

	if _, err := write(params{"expect": second}); err != nil {
		t.Fatal(err)
	}

	if got := read(); got.Value != nil {
		t.Errorf("after it was removed the blob read as %+v", got)
	}
}

type request struct {
	ID       string `json:"id"`
	Action   string `json:"action"`
	Provider string `json:"provider"`
	Method   string `json:"method"`
	Login    string `json:"login"`
	Value    string `json:"value"`
}

type step struct {
	Type   string `json:"type"`
	URL    string `json:"url"`
	Code   string `json:"code"`
	Secret bool   `json:"secret"`
}

// signsInWithACode plays an engine whose one provider signs in by a device
// code: it shows the code, waits, asks for what the page gave, and is
// configured once that is answered.
func signsInWithACode(t *testing.T, r rig) {
	t.Helper()

	publish := func(configured bool) error {
		provider := params{"id": "acme", "name": "Acme", "configured": configured, "sign_in": []params{{"method": "oauth", "name": "Acme account"}}, "accounts": []params{}, "models": []params{{"id": "wide-1", "name": "Wide", "context_window": 1000, "max_tokens": 100}}}

		return r.engine.Call(t.Context(), "engine.publish", params{"providers": []params{provider}}, nil)
	}

	if err := publish(false); err != nil {
		t.Fatal(err)
	}

	signIn := ""

	go func() {
		_ = r.engine.Stream(t.Context(), "engine.serve", params{}, func(event jsontext.Value) error {
			var asked request

			if err := json.Unmarshal(event, &asked); err != nil {
				return err
			}

			switch asked.Action {
			case "accounts.login":
				signIn = asked.ID

				for _, shown := range []params{
					{"type": "open", "url": "https://acme.test/device", "code": "WXYZ-1234"},
					{"type": "waiting"},
					{"type": "paste", "message": "Paste what the page shows", "secret": true},
				} {
					if err := r.engine.Call(t.Context(), "engine.step", params{"id": asked.ID, "step": shown}, nil); err != nil {
						return err
					}
				}

				return nil
			case "accounts.answer":
				if asked.Login != signIn || asked.Value != "the-secret" {
					return r.engine.Call(t.Context(), "engine.reply", params{"id": asked.ID, "error": "that isn't what the page shows"}, nil)
				}

				if err := errors.Join(publish(true), r.engine.Call(t.Context(), "engine.reply", params{"id": asked.ID}, nil)); err != nil {
					return err
				}

				return r.engine.Call(t.Context(), "engine.reply", params{"id": signIn}, nil)
			default:
				return r.engine.Call(t.Context(), "engine.reply", params{"id": asked.ID, "error": "this engine doesn't do " + asked.Action}, nil)
			}
		}, nil)
	}()
}

// connected waits until models.watch says an engine is there.
func connected(t *testing.T, r rig) {
	t.Helper()

	ctx, stop := context.WithCancel(t.Context())
	defer stop()

	err := r.owner.Stream(ctx, "models.watch", params{}, func(event jsontext.Value) error {
		var view struct {
			Connected bool `json:"connected"`
		}

		if err := json.Unmarshal(event, &view); err != nil {
			return err
		}

		if view.Connected {
			stop()
		}

		return nil
	}, nil)
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("models.watch ended with %v before an engine was connected", err)
	}
}

func TestASignInOutlivesTheConnectionThatStartedIt(t *testing.T) {
	t.Parallel()

	r := start(t)

	signsInWithACode(t, r)
	connected(t, r)

	login := params{"id": "login-1", "provider": "acme", "method": "oauth", "browser": "elsewhere"}
	phone := r.another()

	var before []step

	err := phone.Stream(t.Context(), "accounts.login", login, func(event jsontext.Value) error {
		var shown step

		if err := json.Unmarshal(event, &shown); err != nil {
			return err
		}

		before = append(before, shown)

		// The phone opens its browser on the code, and the app is suspended
		// behind it: its connection is gone.
		if shown.Type == "waiting" {
			return phone.Close()
		}

		return nil
	}, nil)
	if err == nil || len(before) != 2 || before[0].Code != "WXYZ-1234" {
		t.Fatalf("the first connection saw %+v and ended with %v, want the code, then waiting, then its connection gone", before, err)
	}

	back := r.another()

	var after []string

	err = back.Stream(t.Context(), "accounts.login", login, func(event jsontext.Value) error {
		var shown step

		if decodeErr := json.Unmarshal(event, &shown); decodeErr != nil {
			return decodeErr
		}

		after = append(after, shown.Type)

		if shown.Type == "paste" {
			return back.Call(t.Context(), "accounts.answer", params{"id": "login-1", "value": "the-secret"}, nil)
		}

		return nil
	}, nil)
	if want := []string{"open", "waiting", "paste", "done"}; err != nil || !slices.Equal(after, want) {
		t.Fatalf("coming back with the same ID saw %q and ended with %v, want %q", after, err, want)
	}

	var view jsontext.Value

	if err := r.owner.Call(t.Context(), "models.list", params{}, &view); err != nil {
		t.Fatal(err)
	}

	if shown := string(view); !strings.Contains(shown, `"configured":true`) || strings.Contains(shown, "the-secret") {
		t.Errorf("models.list answered %s, want the provider configured and what was pasted nowhere in it", shown)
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
		_ = r.owner.Stream(t.Context(), "models.watch", params{}, func(event jsontext.Value) error {
			var got view

			if err := json.Unmarshal(event, &got); err != nil {
				return err
			}

			views <- got

			return nil
		}, nil)
	}()

	if first := <-views; first.Connected || first.Default.Model != nil || len(first.Listings) != 0 {
		t.Fatalf("before anything was chosen models.watch sent %+v", first)
	}

	wide := model{Provider: "acme", ID: "wide-1"}

	r.call(t, "models.set_default", params{"model": wide})

	if chosen := <-views; chosen.Default.Model == nil || *chosen.Default.Model != wide {
		t.Errorf("after models.set_default models.watch sent %+v, want the default %+v", chosen, wide)
	}

	// A listing is the picker's, so models.list shows it and models.watch,
	// which a client keeps open outside a picker, sends nothing for it: the
	// event after one is the next default.
	r.call(t, "models.set_listing", params{"model": wide, "starred": true})

	var listed view

	if err := r.owner.Call(t.Context(), "models.list", params{}, &listed); err != nil || !slices.Equal(listed.Listings, []listing{{Model: wide, Starred: true}}) {
		t.Errorf("after starring a model models.list answered %+v, %v", listed.Listings, err)
	}

	narrow := model{Provider: "acme", ID: "narrow-1"}

	r.call(t, "models.set_default", params{"model": narrow})

	if next := <-views; next.Default.Model == nil || *next.Default.Model != narrow {
		t.Errorf("after starring and then models.set_default, models.watch sent %+v, want the default %+v and nothing for the listing", next, narrow)
	}

	err := r.owner.Call(t.Context(), "models.refresh", params{}, nil)
	if refused, ok := errors.AsType[*api.Error](err); !ok || refused.Code != api.CodeConflict {
		t.Errorf("models.refresh with no engine answered %v, want a conflict", err)
	}

	signsInWithACode(t, r)

	for got := range views {
		if got.Connected {
			break
		}
	}

	err = r.owner.Call(t.Context(), "models.set_default", params{"model": model{Provider: "acme", ID: "gone-1"}}, nil)
	if refused, ok := errors.AsType[*api.Error](err); !ok || refused.Code != api.CodeBadRequest {
		t.Errorf("choosing a model the engine doesn't offer answered %v, want bad_request", err)
	}
}
