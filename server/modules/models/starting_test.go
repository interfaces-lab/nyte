package models_test

import (
	"maps"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest/enginetest"
)

func offering(id, kind string, models ...params) params {
	return params{"id": id, "name": id, "kind": kind, "configured": true, "sign_in": []params{}, "accounts": []params{}, "models": models}
}

func offered(id string, extra params) params {
	model := params{"id": id, "name": id, "context_window": 1000, "max_tokens": 100}
	maps.Copy(model, extra)
	return model
}

func TestAChatThatNamesNoModelIsAnsweredWithTheFirstOneThatCanDoATurn(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	owner := app.Owner()
	engine := enginetest.New(app)
	publish := func(providers ...params) {
		t.Helper()
		app.Engine().Call("engine.publish", params{"providers": providers}).AssertOK()
	}
	starting := func() *nytetest.JSON {
		t.Helper()
		return owner.First("models.watch", params{}).JSON()
	}
	chat := nytetest.NewID("chat")
	owner.Call("chats.create", params{"id": chat}).AssertOK()
	answer := func() *enginetest.Run {
		t.Helper()
		owner.Call("chats.send", params{"chat": chat, "id": nytetest.NewID("entry"), "text": "hello"}).AssertOK()
		run := engine.Claim()
		run.Finish()
		return run
	}

	signedOut := offering("idle", "api", offered("idle-1", nil))
	signedOut["configured"] = false
	harness := offering("claude-code", "harness", offered("opus", nil))
	acme := offering("acme", "api",
		offered("old-1", params{"status": "deprecated"}),
		offered("wide-1", params{"thinking": []string{"low", "high"}, "default_thinking": "low", "modes": []string{"fast", "daybreak"}}),
		offered("narrow-1", nil),
	)
	wide, narrow, opus := model{Provider: "acme", ID: "wide-1"}, model{Provider: "acme", ID: "narrow-1"}, model{Provider: "claude-code", ID: "opus"}

	publish(signedOut)
	starting().Missing("default.model")

	publish(signedOut, harness)
	starting().Equals("default.model", opus)

	publish(harness, signedOut, acme)
	starting().Equals("default.model", wide).Equals("default.thinking", "low")
	answer().Equals("model", wide).Equals("thinking", "low")

	owner.Call("models.set_default", params{"thinking": "high"}).AssertOK()
	starting().Equals("default.model", wide).Equals("default.thinking", "high")

	owner.Call("models.set_listing", params{"model": wide, "hidden": true}).AssertOK()
	starting().Equals("default.model", narrow).Missing("default.thinking")
	owner.Call("models.set_listing", params{"model": wide, "hidden": false}).AssertOK()

	owner.Call("models.set_default", params{"model": opus}).AssertOK()
	starting().Equals("default.model", opus)
	answer().Equals("model", opus)

	publish(acme)
	starting().Equals("default.model", wide)
	publish(acme, harness)
	starting().Equals("default.model", opus)
}

func TestTheProvidersLastPublishedInFullAreListedUntilTheEngineHasLookedAgain(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	acme := offering("acme", "api", offered("wide-1", nil))
	harness := offering("claude-code", "harness", offered("opus", nil))
	agent := offering("opencode-acp", "acp", offered("big", nil))
	listed := func(ids ...string) {
		t.Helper()
		view := app.Owner().First("models.watch", params{}).JSON().Count("providers", len(ids))
		for at, id := range ids {
			view.Equals("providers."+string(rune('0'+at))+".id", id)
		}
	}

	app.Engine().Call("engine.publish", params{"providers": []params{acme, harness, agent}}).AssertOK()
	app.Engine().Call("engine.publish", params{"providers": []params{}, "pending": []string{"harness"}}).AssertOK()
	listed("claude-code")

	app.Restart()
	app.Owner().First("models.watch", params{}).JSON().
		Equals("connected", false).
		Equals("default.model", model{Provider: "acme", ID: "wide-1"})
	listed("acme", "claude-code", "opencode-acp")

	app.Engine().Call("engine.publish", params{"providers": []params{acme}, "pending": []string{"harness", "acp"}}).AssertOK()
	listed("acme", "claude-code", "opencode-acp")

	app.Engine().Call("engine.publish", params{"providers": []params{acme, harness}, "pending": []string{"acp"}}).AssertOK()
	listed("acme", "claude-code", "opencode-acp")

	app.Engine().Call("engine.publish", params{"providers": []params{acme, harness}}).AssertOK()
	listed("acme", "claude-code")

	app.Restart()
	listed("acme", "claude-code")
}

func TestAHarnessOrAgentSwitchedOffAnswersNoChatThatNamesNoModel(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	owner := app.Owner()
	harness := offering("claude-code", "harness", offered("opus", nil))
	agent := offering("opencode-acp", "acp", offered("big", nil))
	acme := offering("acme", "api", offered("wide-1", nil))
	opus, big := model{Provider: "claude-code", ID: "opus"}, model{Provider: "opencode-acp", ID: "big"}
	app.Engine().Call("engine.publish", params{"providers": []params{harness, agent, acme}}).AssertOK()
	list := func() *nytetest.JSON {
		t.Helper()
		return owner.First("models.watch", params{}).JSON()
	}

	owner.Call("models.set_default", params{"model": opus}).AssertOK()
	list().Count("disabled", 0).Equals("default.model", opus)

	owner.Call("models.set_enabled", params{"provider": "claude-code", "enabled": false}).AssertOK()
	owner.Call("models.set_enabled", params{"provider": "claude-code", "enabled": false}).AssertOK()
	list().Equals("disabled", []string{"claude-code"}).Equals("default.model", model{Provider: "acme", ID: "wide-1"})

	app.Engine().Call("engine.publish", params{"providers": []params{harness, agent}}).AssertOK()
	list().Equals("default.model", big)

	owner.Call("models.set_enabled", params{"provider": "claude-code", "enabled": true}).AssertOK()
	list().Count("disabled", 0).Equals("default.model", opus)

	owner.Call("models.set_enabled", params{"provider": "acme", "enabled": false}).AssertCode(api.CodeBadRequest)
	app.Engine().Call("engine.publish", params{"providers": []params{acme}}).AssertOK()
	owner.Call("models.set_enabled", params{"provider": "acme", "enabled": false}).AssertCode(api.CodeBadRequest)
}

func TestAnAgentsUpdateIsListedWithItAndForgottenByARestart(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	behind := offering("claude-code", "harness", offered("opus", nil))
	behind["version"] = "2.1.4"
	behind["update"] = params{"latest": "2.2.0", "command": "claude update", "runs": true, "state": "running", "message": "Running claude update"}
	app.Engine().Call("engine.publish", params{"providers": []params{behind}}).AssertOK()

	app.Owner().First("models.watch", params{}).JSON().
		Equals("providers.0.version", "2.1.4").
		Equals("providers.0.update.latest", "2.2.0").
		Equals("providers.0.update.state", "running")

	app.Owner().Call("models.update_agent", params{"provider": "claude-code"}).AssertCode(api.CodeConflict)

	app.Restart()
	app.Owner().First("models.watch", params{}).JSON().
		Equals("providers.0.version", "2.1.4").
		Missing("providers.0.update")
}

func TestAModelRunsWithItsModesOnUnderItsIDAndTheirs(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	owner := app.Owner()
	acme := offering("acme", "api", offered("wide-1", params{"modes": []string{"fast", "daybreak"}}))
	app.Engine().Call("engine.publish", params{"providers": []params{acme}}).AssertOK()

	for _, id := range []string{"wide-1", "wide-1-fast", "wide-1-daybreak", "wide-1-fast-daybreak"} {
		owner.Call("models.set_default", params{"model": model{Provider: "acme", ID: id}}).AssertOK()
	}
	for _, id := range []string{"wide-1-daybreak-fast", "wide-1-fast-fast", "wide-1-turbo", "wide-1-"} {
		owner.Call("models.set_default", params{"model": model{Provider: "acme", ID: id}}).AssertCode(api.CodeBadRequest)
	}
}

func TestAListPublishedWithAModelPerModeSetIsRestoredWithoutThem(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	wide := offering("acme", "api",
		offered("wide-1-fast", nil),
		offered("wide-1", params{"modes": []string{"fast"}}),
		offered("narrow-1", nil),
	)
	app.Engine().Call("engine.publish", params{"providers": []params{wide}}).AssertOK()
	app.Restart()

	app.Owner().First("models.watch", params{}).JSON().
		Count("providers.0.models", 2).
		Equals("providers.0.models.0.id", "wide-1").
		Equals("providers.0.models.1.id", "narrow-1").
		Equals("default.model", model{Provider: "acme", ID: "wide-1"})
}
