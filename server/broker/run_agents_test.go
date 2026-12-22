package broker_test

import (
	"slices"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest/enginetest"
)

type liveCall struct {
	ID    string `json:"id"`
	Child string `json:"child"`
	Calls []struct {
		ID      string `json:"id"`
		Name    string `json:"name"`
		Outcome string `json:"outcome"`
		Child   string `json:"child"`
	} `json:"calls"`
}

func liveCallOf(j *nytetest.JSON, call string) liveCall {
	items := j.Decode[struct {
		Live struct {
			Items []liveCall `json:"items"`
		} `json:"live"`
	}]("").Live.Items
	at := slices.IndexFunc(items, func(item liveCall) bool { return item.ID == call })
	if at < 0 {
		return liveCall{}
	}
	return items[at]
}

func (c *turn) step() *nytetest.JSON {
	c.t.Helper()
	return c.owner.Call("work.list", params{"chat": c.Chat, "turn": c.read().Turns[0].ID}).JSON()
}

func TestAnExternalAgentsDelegateLinksItsSubagentLiveAndOnceSaved(t *testing.T) {
	t.Parallel()

	r := connect(t)
	parent := r.start("go", nil)
	following := r.owner.Watch("turns.watch", params{"chat": parent.Chat})
	input := params{"task": "count the files"}

	parent.Call("runs.progress", params{"item": "toolu_1", "kind": "tool", "name": "delegate", "input": input}).AssertOK()
	delegated := parent.Watch("tools.run", params{"call": "toolu_1", "name": "delegate", "input": input})
	child := r.next()

	following.Until(func(j *nytetest.JSON) bool { return liveCallOf(j, "toolu_1").Child == child.Chat })

	child.Reply("there are 42 files")
	child.Finish()
	delegated.End().JSON().Equals("output", "there are 42 files")

	parent.makes(enginetest.ToolCall("toolu_1", "delegate", input))
	parent.Call("runs.result", params{"call": "toolu_1", "text": "there are 42 files"}).AssertOK()
	parent.step().Equals("steps.0.child", child.Chat).Equals("steps.0.tool.kind", "delegate")
}

func TestToolsAnExternalAgentRunsFromAScriptAreRecordedInsideIt(t *testing.T) {
	t.Parallel()

	r := connect(t)
	parent := r.start("go", nil)
	following := r.owner.Watch("turns.watch", params{"chat": parent.Chat})
	script := params{"code": "await tools.nyte.delegate({task: 'count the files'})"}

	parent.Call("runs.progress", params{"item": "exec_1", "kind": "tool", "name": "codemode", "input": script}).AssertOK()
	delegated := parent.Watch("tools.run", params{"parent": "exec_1", "name": "delegate", "input": params{"task": "count the files"}})
	child := r.next()

	following.Until(func(j *nytetest.JSON) bool {
		calls := liveCallOf(j, "exec_1").Calls
		return len(calls) == 1 && calls[0].ID == "exec_1:0" && calls[0].Child == child.Chat && calls[0].Outcome == ""
	})

	child.Reply("42")
	child.Finish()
	delegated.End().JSON().Equals("output", "42")
	parent.Call("tools.run", params{"parent": "exec_1", "name": "read_agent", "input": params{"chat": child.Chat}}).AssertOK()

	parent.makes(enginetest.ToolCall("exec_1", "codemode", script))
	parent.Call("runs.result", params{"call": "exec_1", "text": "42"}).AssertOK()
	parent.step().
		Count("steps.0.calls", 2).
		Equals("steps.0.calls.0.id", "exec_1:0").
		Equals("steps.0.calls.0.name", "delegate").
		Equals("steps.0.calls.0.outcome", "ok").
		Equals("steps.0.calls.0.child", child.Chat).
		Equals("steps.0.calls.1.id", "exec_1:1")
}

func TestASubagentOutlivesTheCallAnExternalAgentGaveUpOn(t *testing.T) {
	t.Parallel()

	r := connect(t)
	parent := r.start("go", nil)
	delegated := parent.Watch("tools.run", params{"call": "toolu_1", "name": "delegate", "input": params{"task": "take your time"}})
	child := r.next()

	following := r.owner.Watch("turns.watch", params{"chat": child.Chat})
	delegated.Cancel()
	following.Until(func(j *nytetest.JSON) bool { return j.Decode[link]("chat.parent").Background })

	child.Reply("finally done")
	child.Finish()
	if got := reportsFrom(parent.read(), child.Chat); !slices.Equal(got, []string{"finally done"}) {
		t.Fatalf("reports = %q, want the one the subagent wrote after its call was dropped", got)
	}
}

func TestADelegateThatTimesOutLeavesTheReportToArriveAsAMessage(t *testing.T) {
	t.Parallel()

	r := connect(t)
	parent := r.start("go", nil)
	delegated := parent.uses("delegate", params{"task": "take your time", "timeout": 1})
	child := r.next()

	answered := delegated.End().Decode[message]("entry.message")
	if answered.Outcome != "ok" || !strings.HasPrefix(answered.text(), child.Chat+" is still working.") {
		t.Fatalf("delegate answered %q (%s), want that the subagent is still working", answered.text(), answered.Outcome)
	}

	child.Reply("finally done")
	child.Finish()
	if got := reportsFrom(parent.read(), child.Chat); !slices.Equal(got, []string{"finally done"}) {
		t.Fatalf("reports = %q, want the subagent's", got)
	}
}
