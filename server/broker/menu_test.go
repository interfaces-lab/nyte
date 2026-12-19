package broker_test

import (
	"maps"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/nytetest/enginetest"
)

func (c *turn) described(tool string) string {
	c.t.Helper()
	for _, listed := range c.owner.Call("tools.list", params{"run": c.ID}).Decode[[]struct {
		Name        string `json:"name"`
		Description string `json:"description"`
	}]("tools") {
		if listed.Name == tool {
			return listed.Description
		}
	}
	return ""
}

// A model names the model of the chat it starts by its provider and ID, which
// it can't guess from what the owner calls it. The tools that start a chat say
// which models are on offer, so it names one without searching for it first.
func TestToolsThatStartAChatNameTheModelsOnOffer(t *testing.T) {
	t.Parallel()

	s := connect(t)
	s.publishCatalog()
	s.owner.Call("models.set_listing", params{"model": params{"provider": "antigravity", "id": "gemini-hid"}, "hidden": true}).AssertOK()

	main := s.start("go", params{"folder": realTempDir(t)})
	for _, tool := range []string{"delegate", "thread_start"} {
		described := main.described(tool)
		for _, want := range []string{"antigravity (Antigravity): gemini-4-neon (Gemini Neon)", "gpt-6.3-astra (GPT-6.3 Astra, -fast, -daybreak)", "such as gpt-6.3-astra-fast"} {
			if !strings.Contains(described, want) {
				t.Errorf("%s is described as %q, want it to hold %q", tool, described, want)
			}
		}
		for _, left := range []string{"gemini-old", "gemini-hid", "signed-out"} {
			if strings.Contains(described, left) {
				t.Errorf("%s is described as %q, which names %s", tool, described, left)
			}
		}
	}
}

// publishCatalog has the engine publish two providers that can do turns, one
// that is signed out, and openai, which is signed out and offers nothing.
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

// A model that names the right ID under the wrong provider is told which
// provider offers it, rather than that the one it named offers none.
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
