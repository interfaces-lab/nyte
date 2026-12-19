package extensiontest

import (
	"fmt"
	"runtime"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/nytetest"
)

// failures is a testing.TB that records a fatal failure instead of failing
// the test.
type failures struct {
	testing.TB

	said string
}

func (f *failures) Helper() {}

func (f *failures) Fatalf(format string, args ...any) {
	f.said = fmt.Sprintf(format, args...)
	runtime.Goexit()
}

// answerAgain answers call on a failures and returns what it failed with.
func answerAgain(t *testing.T, call *Call) string {
	t.Helper()

	f := &failures{TB: t}
	call.t = f
	done := make(chan struct{})

	go func() {
		defer close(done)
		call.Answer(nytetest.Params{"notice": "again"})
	}()

	<-done

	return f.said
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
