package app_test

import (
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/gittest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest/enginetest"
)

type runRead struct {
	Runs []struct {
		ID     string `json:"id"`
		Status string `json:"status"`
		Error  string `json:"error"`
	} `json:"runs"`
}

func stoppedWhile(t *testing.T, folder string, during func(r *nytetest.App, run string)) (*nytetest.App, string, claimEvent) {
	t.Helper()

	first := nytetest.New(t)
	chat := nytetest.NewID("chat")

	first.Owner().Call("chats.create", params{"id": chat, "folder": folder}).AssertOK()

	first.Owner().Call("chats.send", params{"chat": chat, "id": nytetest.NewID("entry"), "text": "why does the test fail?"}).AssertOK()

	held := claim(first)
	during(first, held.Run.ID)
	first.Restart()
	return first, chat, held
}

func TestARunWaitingOnTheModelWhenTheServerStopsIsClaimedAgainWithWhatItSaved(t *testing.T) {
	t.Parallel()

	read := nytetest.NewID("call")

	second, chat, held := stoppedWhile(t, "", func(r *nytetest.App, run string) {
		r.Engine().Call("runs.append", params{"run": run, "id": nytetest.NewID("entry"), "parts": []params{{"type": "tool_call", "id": read, "name": "shell", "input": params{"command": "echo read"}}}}).AssertOK()
		r.Engine().Call("tools.call", params{"run": run, "call": read}).AssertOK()
	})

	run := held.Run.ID

	after := second.Owner().Call("chats.read", params{"chat": chat}).Decode[runRead]("")

	if len(after.Runs) != 1 || after.Runs[0].ID != run || after.Runs[0].Status != "queued" {
		t.Fatalf("after the restart the chat's runs are %+v, want run %s queued again", after.Runs, run)
	}

	claimed := enginetest.New(second).Claim()
	again := claimed.Decode[claimEvent]("")
	claimed.Finish()
	if again.Run.ID != run || len(again.History) < 3 {
		t.Errorf("the engine claimed run %s with %d entries, want run %s again with the message, the call and its result", again.Run.ID, len(again.History), run)
	}

	after = second.Owner().Call("chats.read", params{"chat": chat}).Decode[runRead]("")

	if after.Runs[0].Status != "completed" {
		t.Errorf("the run claimed again ended %s, want completed", after.Runs[0].Status)
	}
}

func TestARunWithAToolCallOpenWhenTheServerDiesGoesOnWithoutRunningTheCallAgain(t *testing.T) {
	t.Parallel()

	second, chat, held := stoppedWhile(t, "", func(r *nytetest.App, run string) {
		r.Engine().Call("runs.append", params{"run": run, "id": nytetest.NewID("entry"), "parts": []params{{"type": "tool_call", "id": "call_push", "name": "shell", "input": params{"command": "git push"}}}}).AssertOK()
	})

	after := second.Owner().Call("chats.read", params{"chat": chat}).Decode[runRead]("")

	if len(after.Runs) != 1 || after.Runs[0].ID != held.Run.ID || after.Runs[0].Status != "queued" {
		t.Fatalf("after the restart the chat's runs are %+v, want run %s queued again", after.Runs, held.Run.ID)
	}

	claimed := enginetest.New(second).Claim()
	again := claimed.Decode[claimedAgain]("")
	last := again.History[len(again.History)-1].Message

	if again.Run.ID != held.Run.ID || last.Call != "call_push" || last.Outcome != "unknown" {
		t.Errorf("run %s was claimed again ending with %+v, want run %s ending with call_push, outcome unknown, since it may have run", again.Run.ID, last, held.Run.ID)
	}

	claimed.Call("tools.call", params{"call": "call_push"}).AssertCode(api.CodeConflict)
	claimed.Finish()
}

func TestARunStartedByTwoSteersGoesOnAfterARestartWithTheModelItHad(t *testing.T) {
	t.Parallel()

	r := nytetest.New(t)
	chat := nytetest.NewID("chat")
	r.Owner().Call("chats.create", params{"id": chat, "model": params{"provider": "acme", "id": "first"}}).AssertOK()
	sendTo(t, r, chat)

	engine := enginetest.New(r)
	first := engine.Claim()
	sendTo(t, r, chat)
	sendTo(t, r, chat)
	first.Finish()
	second := engine.Claim()
	r.Owner().Call("chats.update", params{"chat": chat, "model": params{"provider": "acme", "id": "later"}}).AssertOK()

	r.Restart()

	enginetest.New(r).Claim().Equals("run.id", second.ID).Equals("model.id", "first")
}

func TestAContinuationRunFailsAfterARestart(t *testing.T) {
	t.Parallel()

	r := nytetest.New(t)
	chat := newChat(r)
	sendTo(t, r, chat)

	engine := enginetest.New(r)
	first := engine.Claim()
	reply := first.Reply("done")
	first.Finish()
	engine.Continue(chat, reply)

	r.Restart()

	r.Owner().Call("chats.list", nil).JSON().Equals("chats.0.status", "failed")
}

func TestARunClaimedAgainKeepsTheFolderAsItsFirstClaimFoundIt(t *testing.T) {
	t.Parallel()

	repo := gittest.New(t)
	repo.Write("notes.txt", "one\n")
	repo.Commit("base")

	edit := nytetest.NewID("call")

	second, _, held := stoppedWhile(t, repo.Dir, func(r *nytetest.App, run string) {
		r.Engine().Call("runs.append", params{"run": run, "id": nytetest.NewID("entry"), "parts": []params{{"type": "tool_call", "id": edit, "name": "edit", "input": params{"path": "notes.txt", "old": "one", "new": "two"}}}}).AssertOK()
		r.Engine().Call("tools.call", params{"run": run, "call": edit}).AssertOK()
	})

	if held.Run.Before == "" {
		t.Fatal("the first claim took no snapshot of the folder")
	}

	claimed := enginetest.New(second).Claim()
	again := claimed.Decode[claimEvent]("")
	claimed.Finish()
	if again.Run.Before != held.Run.Before {
		t.Errorf("the run claimed again starts from %s, want %s, the folder before its first claim, so undoing it undoes the edit made before the restart", again.Run.Before, held.Run.Before)
	}
}
