package extensiontest

import (
	"encoding/json/jsontext"
	"fmt"
	"runtime"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/nytetest"
)

type failures struct {
	testing.TB

	said string
}

func (f *failures) Helper() {}

func (f *failures) Fatalf(format string, args ...any) {
	f.said = fmt.Sprintf(format, args...)
	runtime.Goexit()
}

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

	ext := &Extension{t: t, answers: map[string]func(*Call) any{}, calls: map[string][]*Call{}, arrived: make(chan struct{})}
	ext.Respond("ping", func(*Call) any { return nytetest.Params{"notice": "pong"} })

	done := make(chan error, 1)
	go func() {
		_, err := ext.answer(t.Context(), "extension.command", jsontext.Value(`{"command":"standup"}`), nil)
		done <- err
	}()
	answered := ext.Await("standup")
	answered.Answer(nytetest.Params{"notice": "asked"})
	if err := <-done; err != nil {
		t.Fatal(err)
	}

	if said := answerAgain(t, answered); said != "the call was answered already" {
		t.Errorf("a second Answer failed with %q, want it to fail as answered already", said)
	}

	if _, err := ext.answer(t.Context(), "extension.command", jsontext.Value(`{"command":"ping"}`), nil); err != nil {
		t.Fatal(err)
	}

	if said := answerAgain(t, ext.Await("ping")); said != "the call was answered already" {
		t.Errorf("an Answer on a call Respond answered failed with %q, want it to fail as answered already", said)
	}
}
