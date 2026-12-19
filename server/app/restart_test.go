package app_test

import (
	"testing"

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

func TestARunWithAToolCallOpenWhenTheServerStopsFailsAndIsNotRunAgain(t *testing.T) {
	t.Parallel()

	second, chat, held := stoppedWhile(t, "", func(r *nytetest.App, run string) {
		r.Engine().Call("runs.append", params{"run": run, "id": nytetest.NewID("entry"), "parts": []params{{"type": "tool_call", "id": "call_push", "name": "shell", "input": params{"command": "git push"}}}}).AssertOK()
	})

	after := second.Owner().Call("chats.read", params{"chat": chat}).Decode[runRead]("")

	if len(after.Runs) != 1 || after.Runs[0].ID != held.Run.ID || after.Runs[0].Status != "failed" {
		t.Fatalf("after the restart the chat's runs are %+v, want run %s failed, since its call may have run", after.Runs, held.Run.ID)
	}

	none := second.Engine().Call("runs.claim", params{}).Decode[struct {
		Run *struct {
			ID string `json:"id"`
		} `json:"run"`
	}]("")

	if none.Run != nil {
		t.Errorf("the engine could claim run %s after the restart, want nothing queued", none.Run.ID)
	}
}

func TestARunThatRanAToolThroughToolsRunFailsAfterARestartAndIsNotRunAgain(t *testing.T) {
	t.Parallel()

	second, chat, held := stoppedWhile(t, t.TempDir(), func(r *nytetest.App, run string) {
		r.Engine().Call("tools.run", params{"run": run, "name": "shell", "input": params{"command": "echo ran"}}).AssertOK()
	})

	after := second.Owner().Call("chats.read", params{"chat": chat}).Decode[runRead]("")

	if len(after.Runs) != 1 || after.Runs[0].ID != held.Run.ID || after.Runs[0].Status != "failed" {
		t.Errorf("after the restart the chat's runs are %+v, want run %s failed, since the command it ran would run again", after.Runs, held.Run.ID)
	}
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
