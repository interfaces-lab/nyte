package extensiontest

import (
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/nytetest"
)

func answerAgain(t *testing.T, call *Call) string {
	t.Helper()

	return strings.Join(nytetest.Failed(t, func(tb testing.TB) {
		tb.Helper()
		call.t = tb
		call.Answer(nytetest.Params{"notice": "again"})
	}), "\n")
}

func TestAnsweringACallThatHasItsAnswerFailsTheTest(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	ext := Register(app, nytetest.Params{"name": "standup", "commands": []nytetest.Params{
		{"name": "standup", "description": "Ask for a standup."},
		{"name": "ping", "description": "Ping."},
	}}).Respond("ping", func(*Call) any { return nytetest.Params{"notice": "pong"} })

	chat := nytetest.NewID("chat")
	app.Owner().Call("chats.create", nytetest.Params{"id": chat}).AssertOK()

	run := app.Owner().Watch("commands.run", nytetest.Params{"name": "standup", "chat": chat, "id": nytetest.NewID("entry")})
	answered := ext.Await("standup")
	answered.Answer(nytetest.Params{"notice": "asked"})
	run.End().JSON().Equals("notice", "asked")

	if said := answerAgain(t, answered); said != "the call was answered already" {
		t.Errorf("a second Answer failed with %q, want it to fail as answered already", said)
	}

	app.Owner().Call("commands.run", nytetest.Params{"name": "ping", "chat": chat, "id": nytetest.NewID("entry")}).JSON().Equals("notice", "pong")

	if said := answerAgain(t, ext.Await("ping")); said != "the call was answered already" {
		t.Errorf("an Answer on a call Respond answered failed with %q, want it to fail as answered already", said)
	}
}
