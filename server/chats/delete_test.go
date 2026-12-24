package chats_test

import (
	"testing"
	"time"
	"uuid"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest/enginetest"
)

func (s *scene) stopping(chat string) {
	s.t.Helper()

	s.Owner().Watch("turns.watch", params{"chat": chat}).Until(func(j *nytetest.JSON) bool { return j.String("runs.0.status") == "stopping" })
}

func ends(t *testing.T, what string, done <-chan struct{}) {
	t.Helper()

	select {
	case <-done:
	case <-time.After(10 * time.Second):
		t.Errorf("%s is still running after the delete answered", what)
	}
}

func TestDeletingWithStopStopsTheChatAndEveryChatBelowIt(t *testing.T) {
	t.Parallel()

	s := play(t)
	child := s.delegating()
	behind := s.engine.Claim()
	inside := s.engine.Delegate(params{"chat": child, "task": "deeper", "background": true})
	s.say("again", "")
	s.claims()

	s.Owner().Call("chats.delete", params{"chat": s.chat, "stop": true}).AssertOK()

	for _, run := range []*enginetest.Run{s.held, behind, inside} {
		run.End().JSON().Equals("run.id", run.ID)
		s.Owner().Call("chats.read", params{"chat": run.Chat}).AssertCode(api.CodeNotFound)
	}
}

func TestDeletingWithStopKillsWhatDoesNotConfirm(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("external work", "")
	s.claims()
	tag := "nyte-test-delete-" + uuid.NewV7().String()
	_, done := startHoldChild(t, tag)
	s.held.Watch("runs.hold", params{"tree": tag}).Next()

	deleted := s.Owner().Watch("chats.delete", params{"chat": s.chat, "stop": true})
	s.stopping(s.chat)
	s.Clock().Pass(10 * time.Second)

	deleted.End().AssertOK()
	ends(t, "the harness", done)
}

func TestDeletingWithStopStopsARunThatStartsMeanwhile(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("go", "")
	s.claims()
	s.held.Reply("on it")
	lease := s.held.Watch("runs.hold", params{})
	lease.Next()
	var run id.Run
	parsed(t, &run, s.held.ID)

	stops, proceed := chats.HoldHalt(run)
	stopped := s.Owner().Watch("runs.stop", params{"chat": s.chat, "run": s.held.ID})
	<-stops
	s.say("and then", "steer")
	deletes, goOn := chats.HoldHalt(run)
	deleted := s.Owner().Watch("chats.delete", params{"chat": s.chat, "stop": true})
	t.Cleanup(proceed)
	t.Cleanup(goOn)
	select {
	case <-deletes:
	case <-time.After(nytetest.Patience):
		t.Fatal("the delete never stopped the run")
	}
	proceed()
	lease.Cancel()
	goOn()

	stopped.End().AssertOK()
	deleted.End().AssertOK()
	s.Owner().Call("chats.read", params{"chat": s.chat}).AssertCode(api.CodeNotFound)
}

func TestOnlyADeleteWithStopEndsWhatTheAgentLeftRunning(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("serve it", "")
	s.claims()
	tag := "nyte-test-delete-" + uuid.NewV7().String()
	_, commandDone := startHoldChild(t, tag)
	lease := s.held.Watch("runs.hold", params{"tree": tag})
	lease.Next()
	s.held.Append(enginetest.ToolCall("c1", "shell", params{"command": "sleep 600", "background": true})).AssertOK()
	s.held.Call("tools.call", params{"call": "c1"}).AssertOK()
	lease.Cancel()
	s.held.Finish()

	other := s.create()
	s.send(other, "serve this too", "")
	kept := s.engine.Claim()
	keptTag := "nyte-test-delete-" + uuid.NewV7().String()
	_, keptDone := startHoldChild(t, keptTag)
	keptLease := kept.Watch("runs.hold", params{"tree": keptTag})
	keptLease.Next()
	keptLease.Cancel()
	kept.Finish()

	s.Owner().Call("chats.delete", params{"chat": other}).AssertOK()
	s.Owner().Call("chats.delete", params{"chat": s.chat, "stop": true}).AssertOK()

	ends(t, "a command the agent left running", commandDone)
	s.Owner().Watch("terminals.watch", params{}).Until(func(j *nytetest.JSON) bool { return string(j.Raw("terminals.0.exit")) != "null" })
	select {
	case <-keptDone:
		t.Error("a delete without stop ended a command of its chat's agent")
	default:
	}
}
