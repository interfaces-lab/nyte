package chats_test

import (
	"encoding"
	"errors"
	"slices"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest/enginetest"
)

// parsed reads text into into, and fails the test when it can't.
func parsed(t *testing.T, into encoding.TextUnmarshaler, text string) {
	t.Helper()

	if err := into.UnmarshalText([]byte(text)); err != nil {
		t.Fatal(err)
	}
}

// A stop reaches the runs its run delegated to, so a tool call the stop
// hasn't ended yet can't start an agent or give one more work once the run
// is stopping: that agent would go on after the stop answered.
func TestAStoppingRunStartsNoAgentsTheStopMisses(t *testing.T) {
	t.Parallel()

	s := play(t)
	s.say("go", "")
	s.claims()
	parent := s.held

	parent.Append(enginetest.ToolCall("c0", "delegate", params{"task": "look around", "background": true})).AssertOK()
	idle := delegated(t, parent.Call("tools.call", params{"call": "c0"}))
	looked := s.engine.Claim()
	looked.Reply("looked")
	looked.Finish()

	parent.Append(called("c1", "wait")).AssertOK()
	tool, _ := s.runs("c1")

	var run id.Run
	parsed(t, &run, parent.ID)
	held, release := chats.HoldHalt(run)
	t.Cleanup(release)
	stopped := s.Owner().Watch("runs.stop", params{"chat": s.chat, "run": parent.ID})

	var c *chats.Chats
	select {
	case c = <-held:
	case <-time.After(nytetest.Patience):
		t.Fatal("runs.stop never came to end the run's claim")
	}

	call := c.Running(run, "c1")
	_, delegateErr := c.Delegate(call.Context, call, chats.Delegation{Task: "start late", Background: true})
	var to id.Chat
	parsed(t, &to, idle)
	sendErr := c.SendTo(call.Context, call, to, "look again")
	release()
	s.ends(tool, stopped)

	for _, child := range s.Owner().Call("chats.list", params{"parent": s.chat}).Decode[[]row]("chats") {
		if slices.Contains([]string{"queued", "running", "stopping", "unresponsive"}, child.Status) {
			t.Errorf("subagent %s's run is %s once runs.stop answered, want it ended", child.ID, child.Status)
		}
	}
	for tool, err := range map[string]error{"Delegate": delegateErr, "SendTo": sendErr} {
		if refused, ok := errors.AsType[*api.Error](err); !ok || refused.Code != api.CodeEnded {
			t.Errorf("%s while the run was stopping answered %v, want it refused as ended", tool, err)
		}
	}
}
