package chats_test

import (
	"slices"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
)

type waitingRun struct {
	ID      string `json:"id"`
	Waiting *struct {
		On    string `json:"on"`
		Chat  string `json:"chat"`
		Title string `json:"title"`
	} `json:"waiting"`
	Retry *struct {
		Attempt int       `json:"attempt"`
		Until   time.Time `json:"until"`
		Reason  string    `json:"reason"`
	} `json:"retry"`
}

func runOf(j *nytetest.JSON, id string) waitingRun {
	runs := j.Decode[[]waitingRun]("runs")
	if at := slices.IndexFunc(runs, func(run waitingRun) bool { return run.ID == id }); at >= 0 {
		return runs[at]
	}
	return waitingRun{}
}

type retryRow struct {
	ID       string `json:"id"`
	Retrying bool   `json:"retrying"`
}

func retrying(j *nytetest.JSON, chat string) bool {
	rows := j.Decode[[]retryRow]("chats")
	return slices.ContainsFunc(rows, func(row retryRow) bool { return row.ID == chat && row.Retrying })
}

func TestARetryShowsOnTheRunAndItsRowUntilTheNextAttemptStreams(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("go", "steer")
	s.claims()

	following := s.Owner().Watch("turns.watch", params{"chat": s.chat})
	listing := s.Owner().Watch("chats.watch", params{})
	next := time.Now().UTC().Add(4 * time.Second).Truncate(time.Millisecond)

	s.held.Call("runs.progress", params{"item": "retry_1", "kind": "retry", "text": "overloaded", "attempt": 1, "until": next.Add(-time.Second)}).AssertOK()
	s.held.Call("runs.progress", params{"item": "retry_2", "kind": "retry", "text": "rate limited", "attempt": 2, "until": next}).AssertOK()

	shown := following.Until(func(j *nytetest.JSON) bool {
		retry := runOf(j, s.held.ID).Retry
		return retry != nil && retry.Attempt == 2
	})
	if retry := runOf(shown, s.held.ID).Retry; retry.Reason != "rate limited" || !retry.Until.Equal(next) {
		t.Errorf("the run's retry is %+v, want attempt 2's reason and the time the next attempt starts, %s", *retry, next)
	}
	listing.Until(func(j *nytetest.JSON) bool { return retrying(j, s.chat) })

	s.held.Progress("r1", "text", "again")
	following.Until(func(j *nytetest.JSON) bool { return runOf(j, s.held.ID).Retry == nil })
	listing.Until(func(j *nytetest.JSON) bool { return !retrying(j, s.chat) })
}

func TestARetryDropsTheCallsTheModelWasWritingAndTheNextCallEndsIt(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("go", "steer")
	s.claims()

	following := s.Owner().Watch("turns.watch", params{"chat": s.chat})
	shows := func(retrying bool, want ...string) {
		t.Helper()
		following.Until(func(j *nytetest.JSON) bool {
			live := j.Decode[change]("").Live
			if live == nil {
				return false
			}
			var got []string
			for _, item := range live.Items {
				got = append(got, item.ID)
			}
			return slices.Equal(got, want) && (runOf(j, s.held.ID).Retry != nil) == retrying
		})
	}

	s.held.Call("runs.progress", params{"item": "running", "kind": "tool", "name": "shell", "input": params{"command": "make"}}).AssertOK()
	s.held.Call("runs.progress", params{"item": "writing", "kind": "tool", "name": "edit"}).AssertOK()
	shows(false, "running", "writing")

	s.held.Progress("retry_1", "retry", "overloaded")
	shows(true, "retry_1", "running")

	s.held.Progress("running", "tool", "ok\n")
	shows(true, "retry_1", "running")

	s.held.Call("runs.progress", params{"item": "again", "kind": "tool", "name": "edit"}).AssertOK()
	shows(false, "running", "again")
}

func TestARetryEndsWhenTheNextAttemptSavesWithoutStreaming(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("go", "steer")
	s.claims()

	listing := s.Owner().Watch("chats.watch", params{})
	s.held.Call("runs.progress", params{"item": "retry_1", "kind": "retry", "text": "overloaded", "attempt": 1, "until": time.Now().UTC()}).AssertOK()
	listing.Until(func(j *nytetest.JSON) bool { return retrying(j, s.chat) })

	s.held.Append(called("c1", "read")).AssertOK()
	listing.Until(func(j *nytetest.JSON) bool { return !retrying(j, s.chat) })
	if retry := runOf(s.Owner().Call("chats.read", params{"chat": s.chat}).JSON(), s.held.ID).Retry; retry != nil {
		t.Errorf("the run still shows retry %+v once the next attempt saved its message", *retry)
	}
}

func TestProgressRefusesFieldsThatDontFitItsKind(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("go", "steer")
	s.claims()

	for _, bad := range []params{
		{"item": "t1", "kind": "text", "text": "hi", "name": "read"},
		{"item": "t1", "kind": "text", "text": "hi", "attempt": 1},
		{"item": "c1", "kind": "tool", "text": "out", "attempt": 1},
		{"item": "c1", "kind": "tool"},
		{"item": "retry_1", "kind": "retry", "text": "busy", "attempt": -1},
	} {
		s.held.Call("runs.progress", bad).AssertCode(api.CodeBadRequest)
	}
}

func TestARunWaitsOnTheOwnerWhileSomethingItAskedIsOpen(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("go", "steer")
	s.claims()

	following := s.Owner().Watch("turns.watch", params{"chat": s.chat})
	following.Until(func(j *nytetest.JSON) bool { return len(j.Decode[[]waitingRun]("runs")) == 1 })

	asked := s.held.Watch("activity.notify", params{"id": "q1", "app": "agent", "state": "blocked", "kind": "question", "msg": "Ship it?", "chat": s.chat, "actions": []params{{"id": "yes", "label": "Yes"}}})
	following.Until(func(j *nytetest.JSON) bool {
		waiting := runOf(j, s.held.ID).Waiting
		return waiting != nil && waiting.On == "owner"
	})

	s.Owner().Call("activity.act", params{"id": "q1", "action": "yes"}).AssertOK()
	asked.Next().Equals("action", "yes")
	following.Until(func(j *nytetest.JSON) bool { return runOf(j, s.held.ID).Waiting == nil })
}

func TestAnExternalAgentTakingTheSteerStillEndsItsWait(t *testing.T) {
	t.Parallel()

	s := play(t)
	child := s.delegating()
	busy := s.engine.Claim()
	s.say("wait for it", "")
	s.claims()
	var run id.Run
	parsed(t, &run, s.held.ID)
	waiting, release := chats.HoldWait(run)
	defer release()
	waited := s.held.Watch("tools.run", params{"call": "w", "name": "await", "input": params{"chat": child}})
	select {
	case <-waiting:
	case <-time.After(nytetest.Patience):
		t.Fatal("await never started waiting for the subagent")
	}

	s.say("what have you found so far?", "steer")
	if got := s.takes(); !slices.Equal(got, []string{"what have you found so far?"}) {
		t.Fatalf("the agent took %q, want the owner's question", got)
	}
	release()
	waited.End().JSON().Equals("outcome", "ok").Equals("output", child+" is still working. Its report will arrive as a message.")
	s.held.Reply("I'm checking")
	busy.Reply("three files")
	busy.Finish()
	if got := texts(s.read(s.chat).Inbox); !slices.Equal(got, []string{"three files"}) {
		t.Errorf("the inbox holds %q, want one report", got)
	}
}
