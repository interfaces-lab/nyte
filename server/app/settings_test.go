package app_test

import (
	"encoding/json/jsontext"
	"slices"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/nytetest"
)

func TestEveryServerSettingSaysWhichPageItGoesOn(t *testing.T) {
	t.Parallel()

	r := nytetest.New(t)

	type setting struct {
		ID      string         `json:"id"`
		Title   string         `json:"title"`
		Page    string         `json:"page"`
		Section string         `json:"section"`
		Type    string         `json:"type"`
		Source  string         `json:"source"`
		Default jsontext.Value `json:"default"`
		Choices []struct {
			Value string `json:"value"`
		} `json:"choices"`
	}
	listed := map[string]setting{}
	for _, s := range r.Owner().Watch("settings.watch", params{}).Next().Decode[[]setting]("settings") {
		if s.Source != "server" {
			continue
		}
		listed[s.ID] = s
		if !slices.Contains([]string{"general", "appearance", "chats", "models", "notifications", "server"}, s.Page) {
			t.Errorf("the server's setting %s is on the page %q, want one of the pages clients have", s.ID, s.Page)
		}
	}

	for _, id := range []string{"agents.inline_ui", "agents.observe", "chats.settle_after"} {
		if got := listed[id]; got.Page != "chats" || got.Section != "Chats" {
			t.Errorf("%s is on page %q section %q, want chats / Chats", id, got.Page, got.Section)
		}
	}
	if got := listed["agents.inline_ui"].Title; got != "Custom blocks in chat" {
		t.Errorf("agents.inline_ui title is %q, want Custom blocks in chat", got)
	}
	if got := listed["agents.sleep"]; got.Page != "server" || got.Section != "Server" {
		t.Errorf("agents.sleep is on page %q section %q, want server / Server", got.Page, got.Section)
	}

	values := func(s setting) []string {
		var choices []string
		for _, c := range s.Choices {
			choices = append(choices, c.Value)
		}
		return choices
	}
	when := listed["notifications.when"]
	if when.Type != "multiple" || string(when.Default) != `["waiting","failed"]` || !slices.Equal(values(when), []string{"waiting", "failed", "done"}) {
		t.Errorf("notifications.when is %+v, want a multiple of waiting, failed and done, waiting and failed by default", when)
	}
	imports := listed["editor.update_imports"]
	if imports.Type != "choice" || string(imports.Default) != `"ask"` || !slices.Equal(values(imports), []string{"ask", "always", "never"}) || imports.Page != "server" {
		t.Errorf("editor.update_imports is %+v, want a choice of ask, always and never on the server page, ask by default", imports)
	}
}
