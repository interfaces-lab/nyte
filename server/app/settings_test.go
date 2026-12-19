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
		Page    string         `json:"page"`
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
		if !slices.Contains([]string{"general", "appearance", "models", "notifications", "server"}, s.Page) {
			t.Errorf("the server's setting %s is on the page %q, want one of the pages clients have", s.ID, s.Page)
		}
	}

	for id, page := range map[string]string{
		"agents.sleep":            "server",
		"storage.snapshot_days":   "server",
		"notifications.when":      "notifications",
		"notifications.subagents": "notifications",
		"notifications.dock":      "notifications",
	} {
		if got := listed[id].Page; got != page {
			t.Errorf("%s is on the page %q, want %s", id, got, page)
		}
	}
	for _, gone := range []string{"agents.keep_awake", "agents.pause_on_sleep", "notifications.enabled", "notifications.waiting", "notifications.failed", "notifications.done", "terminal.theme"} {
		if _, ok := listed[gone]; ok {
			t.Errorf("settings.watch still lists %s", gone)
		}
	}

	when := listed["notifications.when"]
	var choices []string
	for _, c := range when.Choices {
		choices = append(choices, c.Value)
	}
	if when.Type != "multiple" || string(when.Default) != `["waiting","failed"]` || !slices.Equal(choices, []string{"waiting", "failed", "done"}) {
		t.Errorf("notifications.when is %+v, want a multiple of waiting, failed and done, waiting and failed by default", when)
	}
}
