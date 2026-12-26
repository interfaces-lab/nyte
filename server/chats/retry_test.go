package chats_test

import (
	"slices"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
)

func TestTryAgainQueuesTheSameRunOnceHoweverOftenItIsSent(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("fix the build", "")
	s.claims()
	failed := s.held.ID
	s.held.Fail("the model is overloaded")

	waiting := s.engine.Watch("runs.claim", params{"wait": true})
	retry := params{"chat": s.chat, "run": failed}
	s.Owner().Call("runs.retry", retry).AssertOK()
	s.Owner().Call("runs.retry", retry).AssertOK()
	waiting.Next().Equals("run.id", failed)

	if runs := s.read(s.chat).Runs; len(runs) != 1 || runs[0].Status != "running" {
		t.Errorf("want the same run going again, but the chat's runs are %+v", runs)
	}

	waiting.Cancel()
}

// tried is a chat whose run failed and was tried again and claimed, after a
// first try that called a tool when tool is set and left what it was writing.
func tried(t *testing.T, tool bool) *scene {
	t.Helper()

	s := play(t)
	s.say("fix the build", "")
	s.claims()
	if tool {
		s.call("call_1")
		s.held.Respond("call_1", "the log")
	}
	s.held.Progress("text_1", "text", "I am looking at")
	s.held.Fail("the model is overloaded")
	s.retry()
	s.claims()
	return s
}

func (s *scene) retry() {
	s.t.Helper()

	s.Owner().Call("runs.retry", params{"chat": s.chat, "run": s.held.ID}).AssertOK()
}

func (s *scene) shows(status, reason string, transcript ...string) {
	s.t.Helper()

	runs := s.read(s.chat).Runs
	if len(runs) != 1 || runs[0].Partial || runs[0].Status != status || runs[0].Error != reason {
		s.t.Errorf("want one run that is %s with the error %q, but the chat's runs are %+v", status, reason, runs)
	}
	if now := s.transcript(s.chat); !slices.Equal(now, transcript) {
		s.t.Errorf("want the transcript %q, but it is %q", transcript, now)
	}
}

func TestATriedAgainRunIsAnsweredByTheModelChosenSinceItFailed(t *testing.T) {
	t.Parallel()

	one, two := params{"provider": "agent", "id": "one"}, params{"provider": "agent", "id": "two"}
	s := start(t)
	s.chat = newID("chat")
	s.Owner().Call("chats.create", params{"id": s.chat, "model": one}).AssertOK()
	s.say("fix the build", "")
	s.claims()
	s.held.Equals("model.id", "one")
	s.held.Fail("the model is overloaded")

	s.Owner().Call("chats.update", params{"chat": s.chat, "model": two}).AssertOK()
	s.retry()
	s.claims()
	s.held.Equals("model.id", "two")
}

func TestATriedAgainRunThatFailsWithNothingNewShowsItsNewFailure(t *testing.T) {
	t.Parallel()

	s := tried(t, false)
	s.held.Fail("still overloaded")
	s.shows("failed", "still overloaded", "user: fix the build")

	s.retry()
	s.claims()
	s.held.Append(params{"type": "text", "text": "Fixed."}).AssertOK()
	s.held.Finish()
	s.shows("completed", "", "user: fix the build", "assistant: Fixed.")
}

func TestATriedAgainRunThatFailsPartwayKeepsOnlyItsNewPart(t *testing.T) {
	t.Parallel()

	s := tried(t, true)
	watching := s.Owner().Watch("turns.watch", params{"chat": s.chat})
	watching.Next()
	s.held.Progress("text_2", "text", "The build")
	s.held.Fail("still overloaded")

	kept := []string{"user: fix the build", "assistant: call call_1 read", "tool call_1 read ok: the log"}
	s.shows("failed", "still overloaded", append(kept, "assistant: The build")...)
	s.retry()
	s.shows("queued", "", kept...)
	if left := s.entries(s.chat); len(left) != len(kept) {
		t.Errorf("want the cut-off replies gone, but the chat still holds %d entries", len(left))
	}
	watching.Until(func(j *nytetest.JSON) bool {
		return j.String("runs.0.status") == "queued" && !strings.Contains(string(j.Raw("turns.0")), "The build")
	})
}

func TestStoppingATriedAgainRunBeforeItAnswersGivesTheMessageBack(t *testing.T) {
	t.Parallel()

	stop := func(s *scene) *nytetest.JSON {
		stopped := s.Owner().Watch("runs.stop", params{"chat": s.chat, "run": s.held.ID})
		s.held.End()
		return stopped.End().JSON()
	}

	s := tried(t, false)
	stop(s).Equals("withdrawn.0.text", "fix the build")
	if left := s.read(s.chat); left.Head != "" || len(left.Runs) != 0 {
		t.Errorf("want an empty chat, but its head is %q and its runs are %+v", left.Head, left.Runs)
	}

	worked := tried(t, true)
	stop(worked).Missing("withdrawn")
	worked.shows("stopped", "", "user: fix the build", "assistant: call call_1 read", "tool call_1 read ok: the log")
}

func TestARetryKeepsAReplyTheEngineSavedWhole(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("fix the build", "")
	s.claims()
	s.held.Call("runs.append", params{"id": newID("entry"), "parts": []params{{"type": "text", "text": "Fixed."}}, "usage": params{"output": 2}}).AssertOK()
	s.held.Fail("the engine went away")
	s.retry()
	s.claims()
	if history := s.held.Decode[[]entry]("history"); len(history) != 2 || history[1].line() != "assistant: Fixed." {
		t.Errorf("want the engine given the reply it had saved, but it is given %+v", history)
	}

	s.held.Fail("the engine went away again")
	s.shows("failed", "the engine went away again", "user: fix the build", "assistant: Fixed.")
	s.retry()
	s.claims()
	s.held.Finish()
	s.shows("completed", "", "user: fix the build", "assistant: Fixed.")
}

func TestOnlyTheNewestRunOfAChatIsTriedAgainAndOnlyOnceItFailed(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("first", "")
	s.claims()
	first := s.held.ID
	s.held.Fail("the model is overloaded")
	s.say("second", "")
	s.claims()
	s.held.Finish()

	s.Owner().Call("runs.retry", params{"chat": s.chat, "run": first}).AssertCode("conflict")
	s.Owner().Call("runs.retry", params{"chat": s.chat, "run": s.held.ID}).AssertCode("conflict")
}

func TestAChatWithNoMessageTakesTheChoicesOfTheNextTry(t *testing.T) {
	t.Parallel()

	s := start(t)
	first, second := t.TempDir(), t.TempDir()
	s.chat = newID("chat")
	watching := s.Owner().Watch("chats.watch", params{})
	s.Owner().Call("chats.create", params{"id": s.chat, "folder": first, "thinking": "low"}).AssertOK()
	s.Owner().Call("chats.create", params{"id": s.chat, "folder": second, "thinking": "high", "tools": []string{"read"}}).AssertOK()

	s.Owner().Call("chats.read", params{"chat": s.chat}).JSON().
		Equals("chat.folder", second).
		Equals("chat.thinking", "high").
		Equals("chat.tools", []string{"read"})
	watching.Until(func(j *nytetest.JSON) bool {
		rows := j.Decode[[]struct {
			Folder string `json:"folder"`
		}]("chats")
		return len(rows) == 1 && rows[0].Folder == second
	})

	s.say("go", "")
	s.Owner().Call("chats.create", params{"id": s.chat, "folder": first}).AssertCode("conflict")
	s.Owner().Call("chats.create", params{"id": s.chat, "folder": second}).AssertOK()
}

func TestCreatingAnEmptyChatAgainKeepsWhatWasSetSince(t *testing.T) {
	t.Parallel()

	one, two := params{"provider": "agent", "id": "one"}, params{"provider": "agent", "id": "two"}
	folder := t.TempDir()
	s := start(t)
	s.chat = newID("chat")
	created := params{"id": s.chat, "folder": folder, "model": one}
	s.Owner().Call("chats.create", created).AssertOK()
	s.Owner().Call("chats.update", params{"chat": s.chat, "pinned": true, "title": "The build", "model": two}).AssertOK()

	s.Owner().Call("chats.create", created).AssertOK()
	s.Owner().Call("chats.read", params{"chat": s.chat}).JSON().Equals("chat.model.id", "two")

	moved := t.TempDir()
	s.Owner().Call("chats.create", params{"id": s.chat, "folder": moved, "thinking": "high"}).AssertOK()
	s.Owner().Call("chats.read", params{"chat": s.chat}).JSON().
		Equals("chat.folder", moved).
		Equals("chat.title", "The build").
		Equals("chat.thinking", "high").
		Missing("chat.model")
	s.Owner().Watch("chats.watch", params{}).Next().Equals("chats.0.pinned", true)
}

func TestAChatThatGaveItsMessageBackOrHasAChildIsNotMadeAnew(t *testing.T) {
	t.Parallel()

	s := start(t)
	folder, other := t.TempDir(), t.TempDir()
	again := func(chat string) {
		t.Helper()

		s.Owner().Call("chats.create", params{"id": chat, "folder": other}).AssertCode("conflict")
		s.Owner().Call("chats.create", params{"id": chat, "folder": folder, "thinking": "high"}).AssertOK()
		s.Owner().Call("chats.read", params{"chat": chat}).JSON().Equals("chat.folder", folder).Missing("chat.thinking")
	}

	s.chat = newID("chat")
	s.Owner().Call("chats.create", params{"id": s.chat, "folder": folder}).AssertOK()
	s.say("fix the build", "")
	s.Owner().Call("runs.stop", params{"chat": s.chat, "run": s.live()}).AssertOK()
	again(s.chat)

	parent := newID("chat")
	s.Owner().Call("chats.create", params{"id": parent, "folder": folder}).AssertOK()
	s.Owner().Call("chats.create", params{"id": newID("chat"), "side_of": parent}).AssertOK()
	again(parent)
}

func TestARunTriedAgainWhileItsFailureIsBeingSavedKeepsItsNewClaim(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("fix the build", "")
	s.claims()
	var run id.Run
	parsed(t, &run, s.held.ID)
	saved, release := chats.HoldEnd(run)
	defer release()

	finishing := s.held.Watch("runs.finish", params{"error": "the model is overloaded"})
	<-saved
	first := s.held
	s.retry()
	s.claims()
	release()
	finishing.End().AssertOK()
	first.End()

	s.held.Append(params{"type": "text", "text": "Fixed."}).AssertOK()
	s.held.Finish()
	s.shows("completed", "", "user: fix the build", "assistant: Fixed.")
}
