package chats_test

import (
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/nytetest"
)

func TestARowSaysWhatItsChatRunsWithWhenItsRunStartedAndWhyItFailed(t *testing.T) {
	t.Parallel()

	s := play(t)
	listed := func() *nytetest.JSON {
		t.Helper()

		page := s.Owner().Call("chats.list", params{}).JSON().Count("chats", 1)
		return nytetest.NewJSON(t, "the chat's row", page.Raw("chats.0"))
	}

	listed().Equals("new", true).Missing("model").Missing("started_at").Missing("status")

	own := params{"provider": "chat-provider", "id": "chat-model"}
	s.Owner().Call("chats.update", params{"chat": s.chat, "model": own}).AssertOK()
	listed().Equals("model", own)

	watching := s.Owner().Watch("chats.watch", params{})
	s.say("go", "")
	s.claims()
	started := s.Owner().Call("chats.read", params{"chat": s.chat}).JSON().String("runs.0.created_at")
	watching.Until(func(j *nytetest.JSON) bool { return j.Decode[[]row]("chats")[0].Status == "running" }).
		Equals("chats.0.started_at", started).
		Missing("chats.0.new")

	s.held.Call("runs.finish", params{"error": strings.Repeat("x", 600), "failure": "rate_limit"}).AssertOK()
	listed().Equals("status", "failed").
		Equals("error", strings.Repeat("x", 512)).
		Equals("failure", "rate_limit").
		Missing("started_at").
		Missing("new")

	s.say("again", "")
	s.claims()
	s.held.Finish()
	listed().Missing("status").Missing("error").Missing("failure").Missing("started_at").Missing("new").Equals("model", own)
}

func TestARowNamesTheRunThatFailedWhileAWaitingMessageRuns(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("first", "steer")
	s.claims()
	first := s.Owner().Call("chats.read", params{"chat": s.chat}).JSON().String("runs.0.id")
	s.say("later", "queue")
	watching := s.Owner().Watch("chats.watch", params{})
	s.held.Fail("the model refused")

	watching.Until(func(j *nytetest.JSON) bool { return strings.Contains(string(j.Raw("chats.0")), "last_failed") }).
		Equals("chats.0.last_failed", first).
		Missing("chats.0.error")
}
