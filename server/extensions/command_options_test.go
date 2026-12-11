package extensions_test

import (
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/nytetest"
	"github.com/interfaces-lab/nyte/server/nytetest/extensiontest"
)

func TestCommandOptionsFollowTheRegistrationAndRunAsText(t *testing.T) {
	t.Parallel()
	app := nytetest.New(t)
	ext := extensiontest.Register(app, params{"name": "appearance", "commands": []params{
		{"name": "theme", "description": "Switch theme", "options": []params{
			{"value": "midnight blue", "label": "Midnight", "description": "A blue theme"},
			{"value": "light", "label": "Light"},
		}},
		{"name": "note", "description": "Take a note", "takes_text": true},
		{"name": "review", "description": "Review", "hint": "[files]"},
	}}).Respond("theme", func(c *extensiontest.Call) any { return params{"notice": c.String("text")} })
	owner := app.Owner()
	listed := owner.Call("commands.list", params{}).JSON().
		Equals("commands.0.takes_text", true).
		Equals("commands.1.source", "appearance").
		Equals("commands.1.takes_text", true).
		Equals("commands.1.completes", true).
		Count("commands.1.options", 2).
		Equals("commands.1.options.0.label", "Midnight").
		Equals("commands.1.options.0.description", "A blue theme").
		Equals("commands.2.takes_text", true).
		Equals("commands.3.takes_text", true)
	owner.Call("commands.run", params{"name": "theme", "text": listed.String("commands.1.options.0.value"), "id": nytetest.NewID("entry")}).JSON().Equals("notice", "midnight blue")
	ext.Cancel().AssertCode(api.CodeCanceled)
	owner.Watch("extensions.watch", params{}).Until(func(j *nytetest.JSON) bool { return len(j.Decode[[]any]("extensions")) == 0 })
	owner.Call("commands.list", params{}).JSON().Count("commands", 1)
}

func TestCommandOptionsRequireDistinctSingleLineValues(t *testing.T) {
	t.Parallel()
	app := nytetest.New(t)
	for _, options := range [][]params{
		{{"label": "One", "value": "same"}, {"label": "Two", "value": "same"}},
		{{"label": "One", "value": "a\nb"}},
		{{"label": "One", "value": " leading"}},
		{{"label": " ", "value": "x"}},
	} {
		app.Engine().Serve(nil, "extension").Call("extensions.register", params{"name": "appearance", "commands": []params{{"name": "theme", "description": "Switch", "options": options}}}).AssertCode(api.CodeBadRequest)
	}
}
