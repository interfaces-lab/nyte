package chats_test

import (
	"slices"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/nytetest"
)

func gives(j *nytetest.JSON) bool { return strings.Contains(string(j.Raw("")), `"withdrawn":`) }

func (s *scene) waitsToBeTaken() []string {
	s.t.Helper()

	read := s.Owner().Call("chats.read", params{"chat": s.chat}).JSON()
	if !gives(read) {
		return nil
	}
	var texts []string
	for _, message := range read.Decode[[]withdrawn]("withdrawn") {
		texts = append(texts, message.Text)
	}
	return texts
}

// stopsSlowly has the client stop the run, whose engine confirms only once the
// returned func is called.
func (s *scene) stopsSlowly(client *nytetest.Client, keep bool) (stopping *nytetest.Stream, confirm func()) {
	s.t.Helper()

	lease := s.held.Watch("runs.hold", params{})
	lease.Next().Equals("state", "ready")
	asked := params{"chat": s.chat, "run": s.held.ID}
	if keep {
		asked["keep"] = true
	}
	stopping = client.Watch("runs.stop", asked)
	s.Owner().Watch("turns.watch", params{"chat": s.chat}).Until(func(j *nytetest.JSON) bool { return j.String("runs.0.status") == "stopping" })
	return stopping, func() {
		lease.Cancel()
		lease.End()
	}
}

func TestAMessageTakenBackWhileItsClientIsGoneStaysWithTheChat(t *testing.T) {
	t.Parallel()

	s := play(t)
	first := s.say("fix the build", "")
	s.claims()
	also := s.say("and the docs", "steer")

	window := s.Owner().Dial()
	_, confirm := s.stopsSlowly(window, true)
	watching := s.Owner().Watch("turns.watch", params{"chat": s.chat})
	watching.Next().Missing("withdrawn")
	window.Close()
	confirm()

	shown := watching.Until(gives)
	shown.Equals("withdrawn.0.id", first).Equals("withdrawn.0.text", "fix the build").Equals("withdrawn.1.id", also)

	s.Restart()
	if left := s.waitsToBeTaken(); !slices.Equal(left, []string{"fix the build", "and the docs"}) {
		t.Fatalf("after a restart the chat still has %q to give back, want both messages", left)
	}

	following := s.Owner().Watch("turns.watch", params{"chat": s.chat})
	following.Next()
	for range 2 {
		s.Owner().Call("inbox.release", params{"chat": s.chat, "items": []string{first, also}}).AssertOK()
	}
	following.Until(func(j *nytetest.JSON) bool { return !gives(j) })
	s.Restart()
	if left := s.waitsToBeTaken(); len(left) > 0 {
		t.Errorf("the chat gives back %q again, which a client had put in a draft", left)
	}
	s.Owner().Call("runs.stop", params{"chat": s.chat, "run": s.held.ID}).JSON().Equals("withdrawn.0.id", first)
}

func TestOnlyTheClientThatStoppedARunIsGivenItsMessageWhileItIsThere(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("fix the build", "")
	s.claims()
	watching := s.Owner().Watch("turns.watch", params{"chat": s.chat})
	window := s.Owner().Dial()
	stopping, confirm := s.stopsSlowly(window, true)
	confirm()
	stopping.End().JSON().Equals("withdrawn.0.text", "fix the build")

	watching.Until(func(j *nytetest.JSON) bool { return len(j.Decode[[]any]("turns")) == 0 }).Missing("withdrawn")
	if left := s.waitsToBeTaken(); len(left) > 0 {
		t.Errorf("another client is given %q too", left)
	}
	window.Close()
	watching.Until(gives)
}

func TestAnAnsweredStopGivesTheMessageToAClientThatCannotSayItKeptIt(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("fix the build", "")
	s.claims()
	window := s.Owner().Dial()
	window.Call("runs.stop", params{"chat": s.chat, "run": s.held.ID}).JSON().Equals("withdrawn.0.text", "fix the build")
	window.Close()
	s.Restart()
	if left := s.waitsToBeTaken(); len(left) > 0 {
		t.Errorf("the chat still has %q to give back, which the caller was answered with", left)
	}
}
