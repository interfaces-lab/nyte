package chats_test

import (
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest/enginetest"
)

func TestAnEngineTitlesAChatOnlyWhileItHasTheTitleItsFirstMessageGaveIt(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	owner, engine := app.Owner(), enginetest.New(app)
	title := func(chat string) string { return owner.Call("chats.read", params{"chat": chat}).String("chat.title") }
	start := func(create params, text string) *enginetest.Run {
		t.Helper()
		chat := nytetest.NewID("chat")
		create["id"] = chat
		owner.Call("chats.create", create).AssertOK()
		owner.Call("chats.send", params{"chat": chat, "id": nytetest.NewID("entry"), "text": text}).AssertOK()
		return engine.Claim()
	}

	first := start(params{}, "why does fetch time out?\nIt hangs on CI.")
	first.Equals("untitled", true)
	engine.Call("chats.title", params{"chat": first.Chat, "title": "  Timeout for flaky fetch "}).JSON().Equals("titled", true)
	if got := title(first.Chat); got != "Timeout for flaky fetch" {
		t.Errorf("the engine's title left the chat titled %q, want Timeout for flaky fetch", got)
	}
	engine.Call("chats.title", params{"chat": first.Chat, "title": "Another title"}).JSON().Equals("titled", false)
	first.Finish()

	owner.Call("chats.send", params{"chat": first.Chat, "id": nytetest.NewID("entry"), "text": "thanks"}).AssertOK()
	again := engine.Claim()
	again.Missing("untitled")
	again.Finish()

	renamed := start(params{}, "hey")
	owner.Call("chats.update", params{"chat": renamed.Chat, "title": "Mine"}).AssertOK()
	engine.Call("chats.title", params{"chat": renamed.Chat, "title": "Greeting"}).JSON().Equals("titled", false)
	if got := title(renamed.Chat); got != "Mine" {
		t.Errorf("the owner's title became %q, want Mine kept", got)
	}
	renamed.Finish()

	named := start(params{"title": "Named at the start"}, "look at the logs")
	named.Missing("untitled")
	engine.Call("chats.title", params{"chat": named.Chat, "title": "Logs"}).JSON().Equals("titled", false)
	named.Finish()

	engine.Call("chats.title", params{"chat": first.Chat, "title": "two\nlines"}).AssertCode(api.CodeBadRequest)
	owner.Call("chats.title", params{"chat": first.Chat, "title": "Owner"}).AssertCode(api.CodeDenied)
}
