package models_test

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"maps"
	"slices"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest/enginetest"
)

type params = nytetest.Params

type model struct {
	Provider string `json:"provider"`
	ID       string `json:"id"`
}

func TestARunIsAnsweredWithTheChatsModelOrTheDefault(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	owner := app.Owner()
	engine := enginetest.New(app)
	answer := func(chat string) *enginetest.Run {
		t.Helper()
		owner.Call("chats.send", params{"chat": chat, "id": nytetest.NewID("entry"), "text": "hello"}).AssertOK()
		run := engine.Claim()
		run.Finish()
		return run
	}
	plain := nytetest.NewID("chat")
	owner.Call("chats.create", params{"id": plain}).AssertOK()
	first := answer(plain).Decode[struct {
		Model    *model `json:"model"`
		Thinking string `json:"thinking"`
	}]("")
	if first.Model != nil || first.Thinking != "" {
		t.Fatalf("before a default was chosen the claim said %+v, want no model and no thinking level", first)
	}

	wide := model{Provider: "acme", ID: "wide-1"}
	owner.Call("models.set_default", params{"model": wide, "thinking": "high"}).JSON().Equals("model", wide).Equals("thinking", "high")
	answer(plain).Equals("model", wide).Equals("thinking", "high")

	narrow := model{Provider: "acme", ID: "narrow-1"}
	own := nytetest.NewID("chat")
	owner.Call("chats.create", params{"id": own, "model": narrow}).AssertOK()
	answer(own).Equals("model", narrow).Equals("thinking", "high")
	owner.Call("chats.update", params{"chat": own, "thinking": "off", "model": wide}).AssertOK()
	answer(own).Equals("model", wide).Equals("thinking", "off")
	owner.Call("chats.read", params{"chat": own}).JSON().Equals("chat.model", wide).Equals("chat.thinking", "off")
	owner.Call("chats.update", params{"chat": own, "thinking": "enormous"}).AssertCode(api.CodeBadRequest)
}

type blob struct {
	Value   *string `json:"value"`
	Version string  `json:"version"`
}

func TestOnlyTheEngineReadsABlobAndAStaleWriteIsRefused(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	read := func() blob {
		return app.Engine().Call("blobs.read", params{"name": "accounts"}).Decode[blob]("")
	}
	write := func(input params) *nytetest.Result {
		input["name"] = "accounts"
		return app.Engine().Call("blobs.write", input)
	}
	if got := read(); got.Value != nil || got.Version != "" {
		t.Fatalf("unwritten blob read as %+v", got)
	}

	first := write(params{"value": "one", "expect": "absent"}).String("version")
	if got := read(); got.Value == nil || *got.Value != "one" || got.Version != first {
		t.Fatalf("after first write read %+v, want one at %s", got, first)
	}

	second := write(params{"value": "two", "expect": first}).String("version")
	if second == first {
		t.Fatalf("writing over %s did not change version", first)
	}
	for _, stale := range []string{first, "absent"} {
		write(params{"value": "late", "expect": stale}).AssertCode(api.CodeConflict)
	}
	if got := read(); got.Value == nil || *got.Value != "two" {
		t.Errorf("after refused writes read %+v, want two", got)
	}

	for _, method := range []string{"blobs.read", "blobs.write"} {
		app.Owner().Call(method, params{"name": "accounts"}).AssertCode(api.CodeDenied)
	}
	write(params{"expect": second}).AssertOK()
	if got := read(); got.Value != nil {
		t.Errorf("after removal read %+v", got)
	}
}

func publishAcme(engine *nytetest.Client, extra params) *nytetest.Result {
	provider := params{
		"id": "acme", "name": "Acme", "configured": false,
		"sign_in":  []params{{"method": "oauth", "name": "Acme account"}},
		"accounts": []params{},
		"models":   []params{{"id": "wide-1", "name": "Wide", "context_window": 1000, "max_tokens": 100}},
	}
	maps.Copy(provider, extra)
	return engine.Call("engine.publish", params{"providers": []params{provider}})
}

func signsInWithACode(t *testing.T, app *nytetest.App) {
	t.Helper()
	publishAcme(app.Engine(), nil).AssertOK()
	answered := make(chan struct{})
	app.Engine().Serve(func(ctx context.Context, method string, input jsontext.Value, emit func(any) error) (any, error) {
		switch method {
		case "accounts.login":
			for _, step := range []params{
				{"type": "open", "url": "https://acme.test/device", "code": "WXYZ-1234"},
				{"type": "waiting"},
				{"type": "paste", "message": "Paste what the page shows", "secret": true},
			} {
				if err := emit(step); err != nil {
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
			if err := publishAcme(app.Engine(), params{"configured": true}).Err(); err != nil {
				return nil, err
			}
			close(answered)
			return params{}, nil
		default:
			return nil, &api.Error{Code: api.CodeNotFound, Message: "this engine doesn't do " + method}
		}
	}, "models")
}

func TestASignInOutlivesTheConnectionThatStartedIt(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	signsInWithACode(t, app)
	owner := app.Owner()
	views := owner.Watch("models.watch", params{})
	views.Until(func(j *nytetest.JSON) bool { return j.Decode[bool]("connected") })
	views.Cancel()
	views.End().AssertCode(api.CodeCanceled)

	login := params{"id": "login-1", "provider": "acme", "method": "oauth", "browser": "elsewhere"}
	phone := owner.Dial()
	before := phone.Watch("accounts.login", login)
	before.Next().Equals("type", "open").Equals("code", "WXYZ-1234")
	before.Next().Equals("type", "waiting")
	if before.Answered() {
		t.Fatal("login completed before the phone disconnected")
	}

	phone.Close()
	before.End()
	back := owner.Dial()
	after := back.Watch("accounts.login", login)
	after.Next().Equals("type", "open")
	after.Next().Equals("type", "waiting")
	after.Next().Equals("type", "paste")
	back.Call("accounts.answer", params{"id": "login-1", "value": "the-secret"}).AssertOK()
	after.Next().Equals("type", "done")
	after.End().AssertOK()
	after.AssertNoMore()

	view := owner.First("models.watch", params{}).JSON().Raw("")
	if text := string(view); !strings.Contains(text, `"configured":true`) || strings.Contains(text, "the-secret") {
		t.Errorf("models.watch sent %s, want configured without secret", text)
	}
}

func TestTheOwnersChoicesShowOnModelsWatch(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	owner := app.Owner()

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

	views := owner.Watch("models.watch", params{})
	if first := views.Next().Decode[view](""); first.Connected || first.Default.Model != nil || len(first.Listings) != 0 {
		t.Fatalf("initial models.watch sent %+v", first)
	}

	wide := model{Provider: "acme", ID: "wide-1"}
	owner.Call("models.set_default", params{"model": wide}).AssertOK()
	if chosen := views.Next().Decode[view](""); chosen.Default.Model == nil || *chosen.Default.Model != wide {
		t.Errorf("after models.set_default got %+v, want %+v", chosen, wide)
	}

	owner.Call("models.set_listing", params{"model": wide, "starred": true}).AssertOK()
	if starred := views.Next().Decode[view](""); !slices.Equal(starred.Listings, []listing{{Model: wide, Starred: true}}) {
		t.Errorf("after starring models.watch sent listings %+v", starred.Listings)
	}

	narrow := model{Provider: "acme", ID: "narrow-1"}
	owner.Call("models.set_default", params{"model": narrow}).AssertOK()
	if next := views.Next().Decode[view](""); next.Default.Model == nil || *next.Default.Model != narrow {
		t.Errorf("after starring + set_default got %+v, want %+v", next, narrow)
	}

	owner.Call("models.refresh", params{}).AssertCode(api.CodeConflict)
	signsInWithACode(t, app)
	connected := views.Until(func(j *nytetest.JSON) bool { return j.Decode[bool]("connected") })
	if listed := owner.First("models.watch", params{}).JSON(); string(listed.Raw("")) != string(connected.Raw("")) {
		t.Errorf("a models.watch followed to %s, and a new one began with %s; want the same", connected.Raw(""), listed.Raw(""))
	}
	owner.Call("models.set_default", params{"model": model{Provider: "acme", ID: "gone-1"}}).AssertCode(api.CodeBadRequest)
}

func TestARefreshAnswersWithTheModelsItAddedAndRemoved(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	acme := func(models ...params) params {
		return params{"models": models}
	}
	wide := params{"id": "wide-1", "name": "Wide"}
	next := params{"id": "wide-2", "name": "Wide 2"}
	publishAcme(app.Engine(), acme(wide)).AssertOK()
	catalogs := make(chan params, 2)
	app.Engine().Serve(func(_ context.Context, method string, _ jsontext.Value, _ func(any) error) (any, error) {
		if method != "models.refresh" {
			return nil, &api.Error{Code: api.CodeNotFound, Message: "this engine doesn't do " + method}
		}
		if err := publishAcme(app.Engine(), <-catalogs).Err(); err != nil {
			return nil, err
		}
		return params{}, nil
	}, "models")

	type change struct {
		Provider string `json:"provider"`
		ID       string `json:"id"`
		Name     string `json:"name"`
	}
	type changes struct {
		Added   []change `json:"added"`
		Removed []change `json:"removed"`
	}
	refresh := func(catalog params, want changes) {
		t.Helper()
		catalogs <- catalog
		if got := app.Owner().Call("models.refresh", params{}).Decode[changes](""); !slices.Equal(got.Added, want.Added) || !slices.Equal(got.Removed, want.Removed) {
			t.Errorf("models.refresh answered %+v, want %+v", got, want)
		}
	}

	refresh(acme(next, wide), changes{Added: []change{{"acme", "wide-2", "Wide 2"}}})
	refresh(acme(next, wide), changes{})
	refresh(acme(next), changes{Removed: []change{{"acme", "wide-1", "Wide"}}})
}

func TestAPublishedProviderHasOneKindAndOneID(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	provider := func(id, kind string) params {
		return params{"id": id, "name": id, "kind": kind, "configured": true, "sign_in": []params{}, "accounts": []params{}, "models": []params{}}
	}
	publish := func(input params) *nytetest.Result { return app.Engine().Call("engine.publish", input) }
	problem := params{"provider": "antigravity", "message": "models.json can't take the ID of an agent"}

	publish(params{
		"providers": []params{provider("opencode", "api"), provider("claude-code", "harness"), provider("opencode-acp", "acp")},
		"problems":  []params{problem},
	}).AssertOK()

	app.Owner().First("models.watch", params{}).JSON().
		Count("providers", 3).
		Equals("providers.0.id", "opencode").Equals("providers.0.kind", "api").
		Equals("providers.1.id", "claude-code").Equals("providers.1.kind", "harness").
		Equals("providers.2.id", "opencode-acp").Equals("providers.2.kind", "acp").
		Equals("problems", []params{problem})

	publish(params{"providers": []params{provider("opencode", "api"), provider("opencode", "acp")}}).AssertCode(api.CodeBadRequest)
	publish(params{"providers": []params{provider("opencode", "agent")}}).AssertCode(api.CodeBadRequest)
	app.Owner().First("models.watch", params{}).JSON().Count("providers", 3)
}
