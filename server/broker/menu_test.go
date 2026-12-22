package broker_test

import (
	"maps"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/nytetest/enginetest"
)

func TestDelegateNamesTheModelsOnOffer(t *testing.T) {
	t.Parallel()

	s := connect(t)
	s.publishCatalog()
	s.owner.Call("models.set_listing", params{"model": params{"provider": "antigravity", "id": "gemini-hid"}, "hidden": true}).AssertOK()

	main := s.start("go", params{"folder": realTempDir(t)})
	described := ""
	for _, listed := range s.owner.Call("tools.list", params{"run": main.ID}).Decode[[]struct {
		Name        string `json:"name"`
		Description string `json:"description"`
	}]("tools") {
		if listed.Name == "delegate" {
			described = listed.Description
		}
	}
	for _, want := range []string{"antigravity (Antigravity): gemini-4-neon (Gemini Neon)", "gpt-6.3-astra (-fast, -daybreak)", "such as gpt-6.3-astra-fast"} {
		if !strings.Contains(described, want) {
			t.Errorf("delegate is described as %q, want it to hold %q", described, want)
		}
	}
	for _, left := range []string{"gemini-old", "gemini-hid", "signed-out"} {
		if strings.Contains(described, left) {
			t.Errorf("delegate is described as %q, which names %s", described, left)
		}
	}
}

func (s *session) publishCatalog() {
	s.t.Helper()
	model := func(id, name string, more params) params {
		m := params{"id": id, "name": name}
		maps.Copy(m, more)
		return m
	}
	provider := func(id, name string, configured bool, models ...params) params {
		return params{"id": id, "name": name, "kind": "api", "configured": configured, "sign_in": []params{}, "accounts": []params{}, "models": models}
	}
	s.app.Engine().Call("engine.publish", params{"providers": []params{
		provider("antigravity", "Antigravity", true, model("gemini-4-neon", "Gemini Neon", nil), model("gemini-old", "Gemini Old", params{"status": "deprecated"}), model("gemini-hid", "Gemini Hid", nil)),
		provider("openai-codex", "Codex", true, model("gpt-6.3-astra", "GPT-6.3 Astra", params{"modes": []string{"fast", "daybreak"}})),
		provider("signed-out", "Signed Out", false, model("nope", "Nope", nil)),
		provider("openai", "OpenAI", false),
	}}).AssertOK()
}

func TestDelegatingToAModelOfAnotherProviderNamesTheOneThatOffersIt(t *testing.T) {
	t.Parallel()

	s := connect(t)
	s.publishCatalog()
	main := s.start("go", params{"folder": realTempDir(t)})
	main.makes(enginetest.ToolCall("c1", "delegate", params{"task": "count the files", "model": params{"provider": "openai", "id": "gpt-6.3-astra-fast"}}))
	saved := main.call().End().Decode[message]("entry.message")
	if saved.Outcome != "error" || !strings.Contains(saved.text(), "it is offered as openai-codex/gpt-6.3-astra-fast") {
		t.Errorf("delegate to openai/gpt-6.3-astra-fast answered %s %q, want an error naming openai-codex/gpt-6.3-astra-fast", saved.Outcome, saved.text())
	}
}
