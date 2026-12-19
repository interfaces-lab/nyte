package app_test

import (
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/internal/nytetest"
)

type workRead struct {
	Runs []struct {
		ID       string `json:"id"`
		Chat     string `json:"chat"`
		Title    string `json:"title"`
		Archived bool   `json:"archived"`
		Status   string `json:"status"`
		External bool   `json:"external"`
		Calling  bool   `json:"calling"`
		Waiting  bool   `json:"waiting"`
		Fate     string `json:"fate"`
	} `json:"runs"`
	Terminals []struct {
		ID      string `json:"id"`
		Name    string `json:"name"`
		Chat    string `json:"chat"`
		Resumes bool   `json:"resumes"`
	} `json:"terminals"`
}

type claimedAgain struct {
	Run struct {
		ID string `json:"id"`
	} `json:"run"`
	History []struct {
		Message struct {
			Role    string `json:"role"`
			Call    string `json:"call"`
			Outcome string `json:"outcome"`
			Parts   []struct {
				Text string `json:"text"`
			} `json:"parts"`
		} `json:"message"`
	} `json:"history"`
}

func folderChat(t *testing.T, r *nytetest.App) (chat, folder string) {
	t.Helper()

	chat, folder = nytetest.NewID("chat"), t.TempDir()
	r.Owner().Call("chats.create", params{"id": chat, "folder": folder}).AssertOK()

	return chat, folder
}

// gated starts a shell call in run that waits for a line on a FIFO in folder,
// and answers with the call, once its command is running, and the FIFO's
// writing end.
func gated(t *testing.T, r *nytetest.App, run, folder string) (*nytetest.Stream, *os.File) {
	t.Helper()

	gate := filepath.Join(folder, "gate")
	if err := syscall.Mkfifo(gate, 0o600); err != nil {
		t.Fatal(err)
	}

	call := nytetest.NewID("call")
	r.Engine().Call("runs.append", params{"run": run, "id": nytetest.NewID("entry"), "parts": []params{{"type": "tool_call", "id": call, "name": "shell", "input": params{"command": `read line < gate && echo "$line"`}}}}).AssertOK()
	running := r.Engine().Watch("tools.call", params{"run": run, "call": call})

	opened := make(chan *os.File, 1)
	go func() {
		// Opening a FIFO to write waits for its reader: the command.
		writer, err := os.OpenFile(gate, os.O_WRONLY, 0)
		if err != nil {
			t.Error(err)
		}
		opened <- writer
	}()

	select {
	case writer := <-opened:
		t.Cleanup(func() { _ = writer.Close() })

		return running, writer
	case <-time.After(nytetest.Patience):
		t.Fatal("the shell call never started its command")

		return nil, nil
	}
}

func readRuns(r *nytetest.App, chat string) runRead {
	r.T().Helper()

	return r.Owner().Call("chats.read", params{"chat": chat}).Decode[runRead]("")
}

func TestAServerStoppedWhileARunWaitsOnTheModelResumesItUnderTheSameID(t *testing.T) {
	t.Parallel()

	r := nytetest.New(t)
	claims := holding(r.Engine())
	chat := newChat(r)

	sendTo(t, r, chat)
	held := claims.take()
	r.Engine().Call("runs.progress", params{"run": held.Run.ID, "item": "reply", "kind": "text", "text": "half a rep"}).AssertOK()

	r.Owner().Call("server.stop", nil).AssertOK()
	held.claim.End()

	later := newChat(r)
	sendTo(t, r, later)

	none := r.Engine().Call("runs.claim", params{}).Decode[struct {
		Run *struct {
			ID string `json:"id"`
		} `json:"run"`
	}]("")
	if none.Run != nil {
		t.Errorf("the engine claimed run %s while the server stopped", none.Run.ID)
	}

	r.Restart()

	if after := readRuns(r, chat); len(after.Runs) != 1 || after.Runs[0].ID != held.Run.ID || after.Runs[0].Status != "queued" {
		t.Fatalf("after the restart the chat's runs are %+v, want run %s queued again", after.Runs, held.Run.ID)
	}

	claimed := map[string]int{}
	for range 2 {
		again := claim(r)
		claimed[again.Run.ID] = len(again.History)
	}

	if entries, ok := claimed[held.Run.ID]; !ok || entries != 1 {
		t.Errorf("after the restart the engine claimed %v, want run %s again with the message it saved and none of the reply it was writing", claimed, held.Run.ID)
	}
}

func TestStoppingTheServerLetsARunningToolFinishFirst(t *testing.T) {
	t.Parallel()

	r := nytetest.New(t)
	claims := holding(r.Engine())
	calling, folder := folderChat(t, r)
	waiting := newChat(r)

	sendTo(t, r, calling)
	callingRun := claims.take()
	sendTo(t, r, waiting)
	waitingRun := claims.take()

	running, gate := gated(t, r, callingRun.Run.ID, folder)

	work := r.Owner().Call("server.work", nil).Decode[workRead]("")
	for _, run := range work.Runs {
		if run.ID == callingRun.Run.ID && (!run.Calling || run.Fate != "waits") {
			t.Errorf("server.work says the run in a tool call is %+v, want it calling, with fate waits", run)
		}
	}

	stopping := r.Owner().Watch("server.stop", nil)

	// The run waiting on the model lets go at once: the stop has begun.
	waitingRun.claim.End()

	if running.Answered() || callingRun.claim.Answered() || stopping.Answered() {
		t.Fatal("the stop cut off a running tool call, or let go of its run, before the call ended")
	}

	if _, err := gate.WriteString("finished\n"); err != nil {
		t.Fatal(err)
	}

	running.End().AssertOK()
	callingRun.claim.End()
	stopping.End().AssertOK()

	r.Restart()

	if after := readRuns(r, calling); len(after.Runs) != 1 || after.Runs[0].ID != callingRun.Run.ID || after.Runs[0].Status != "queued" {
		t.Fatalf("after the restart the chat's runs are %+v, want run %s queued again", after.Runs, callingRun.Run.ID)
	}

	var again claimedAgain
	for range 2 {
		if again = r.Engine().Watch("runs.claim", params{"wait": true}).Next().Decode[claimedAgain](""); again.Run.ID == callingRun.Run.ID {
			break
		}
	}

	last := again.History[len(again.History)-1].Message
	if again.Run.ID != callingRun.Run.ID || last.Role != "tool" || last.Outcome != "ok" || len(last.Parts) == 0 || !strings.Contains(last.Parts[0].Text, "finished") {
		t.Errorf("run %s was claimed again ending with %+v, want run %s with the call's whole result", again.Run.ID, last, callingRun.Run.ID)
	}
}

func TestAToolStillRunningWhenTheStopStopsWaitingFailsItsRun(t *testing.T) {
	t.Parallel()

	r := nytetest.New(t)
	claims := holding(r.Engine())
	chat, folder := folderChat(t, r)

	sendTo(t, r, chat)
	held := claims.take()
	running, _ := gated(t, r, held.Run.ID, folder)

	stopping := r.Owner().Watch("server.stop", nil)
	r.Clock().Pass(10 * time.Second)
	stopping.End().AssertOK()

	if running.Answered() {
		t.Error("the tool call ended before the server stopped, though its command waits on the test")
	}

	r.Restart()

	after := readRuns(r, chat)
	if len(after.Runs) != 1 || after.Runs[0].ID != held.Run.ID || after.Runs[0].Status != "failed" || !strings.HasPrefix(after.Runs[0].Error, "interrupted") {
		t.Fatalf("after the restart the chat's runs are %+v, want run %s failed as interrupted, since its command was cut off", after.Runs, held.Run.ID)
	}

	none := r.Engine().Call("runs.claim", params{}).Decode[struct {
		Run *struct {
			ID string `json:"id"`
		} `json:"run"`
	}]("")
	if none.Run != nil {
		t.Errorf("the engine could claim run %s after the restart, want nothing queued", none.Run.ID)
	}
}

func TestAnExternalRunIsCountedAsLostAndFailsWhenTheServerStops(t *testing.T) {
	t.Parallel()

	r := nytetest.New(t)
	chat := newChat(r)

	sendTo(t, r, chat)
	held := claim(r)
	hold := r.Engine().Watch("runs.hold", params{"run": held.Run.ID})
	hold.Next()

	queued := nytetest.NewID("entry")
	r.Owner().Call("chats.send", params{"chat": chat, "id": queued, "text": "and then?", "delivery": "queue"}).AssertOK()

	work := r.Owner().Call("server.work", nil).Decode[workRead]("")
	if len(work.Runs) != 1 || work.Runs[0].ID != held.Run.ID || !work.Runs[0].External || work.Runs[0].Fate != "fails" || !work.Runs[0].Waiting {
		t.Fatalf("server.work says %+v, want run %s external, with fate fails and a message waiting", work.Runs, held.Run.ID)
	}

	r.Owner().Call("server.stop", nil).AssertOK()
	r.Restart()

	after := readRuns(r, chat)
	if len(after.Runs) != 2 || after.Runs[0].ID != held.Run.ID || after.Runs[0].Status != "failed" || !strings.HasPrefix(after.Runs[0].Error, "interrupted") || after.Runs[1].Status != "queued" {
		t.Errorf("after the restart the chat's runs are %+v, want run %s failed as interrupted and the waiting message's run queued", after.Runs, held.Run.ID)
	}
}

func TestServerWorkCountsArchivedChatsJobsAndWhenTheServerStarted(t *testing.T) {
	t.Parallel()

	r := nytetest.New(t)
	archived, folder := folderChat(t, r)

	sendTo(t, r, archived)
	held := claim(r)
	r.Owner().Call("chats.archive", params{"chat": archived, "archived": true}).AssertOK()

	job := nytetest.NewID("term")
	r.Owner().Call("terminals.start", params{"id": job, "folder": folder, "command": "exec sleep 600", "chat": archived, "columns": 80, "rows": 24}).AssertOK()
	t.Cleanup(func() { r.Owner().Call("terminals.stop", params{"id": job}) })

	work := r.Owner().Call("server.work", nil).Decode[workRead]("")

	if len(work.Runs) != 1 || work.Runs[0].ID != held.Run.ID || !work.Runs[0].Archived || work.Runs[0].Status != "running" || work.Runs[0].Fate != "resumes" {
		t.Errorf("server.work counts the runs %+v, want run %s of the archived chat, running, with fate resumes", work.Runs, held.Run.ID)
	}

	if len(work.Terminals) != 1 || work.Terminals[0].ID != job || work.Terminals[0].Name != "exec sleep 600" || work.Terminals[0].Chat != archived || work.Terminals[0].Resumes {
		t.Errorf("server.work counts the terminals %+v, want the job %s by its command", work.Terminals, job)
	}

	version := r.Owner().Call("server.version", nil).Decode[struct {
		StartedAt time.Time `json:"started_at"`
	}]("")
	if version.StartedAt.IsZero() || version.StartedAt.After(time.Now()) {
		t.Errorf("server.version says the server started at %v, want a time before now", version.StartedAt)
	}
}
