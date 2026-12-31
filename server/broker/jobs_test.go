package broker_test

import (
	"os"
	"regexp"
	"slices"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest/enginetest"
)

type record struct {
	ID      string `json:"id"`
	App     string `json:"app"`
	State   string `json:"state"`
	Title   string `json:"title"`
	Msg     string `json:"msg"`
	Chat    string `json:"chat"`
	Actions []struct {
		ID string `json:"id"`
	} `json:"actions"`
}

func waitForJob(stream *nytetest.Stream, job string, matches func(record) bool) record {
	var found record
	stream.Until(func(j *nytetest.JSON) bool {
		for _, r := range j.Decode[[]record]("records") {
			if r.ID == job && matches(r) {
				found = r
				return true
			}
		}
		return false
	})
	return found
}

type terminal struct {
	ID string `json:"id"`
}

type jobTold struct {
	ID      string `json:"id"`
	Command string `json:"command"`
}

// release lets a command go on that reads a line from the pipe hold.
func release(t *testing.T, hold string) {
	t.Helper()

	if err := os.WriteFile(hold, []byte("go\n"), 0o600); err != nil {
		t.Fatal(err)
	}
}

var jobID = regexp.MustCompile(`term_[0-9a-f-]{36}`)

func (c *turn) backgrounds(command string) string {
	c.t.Helper()
	started := c.used("shell", params{"command": command, "background": true})
	job := jobID.FindString(started.text())
	if started.Outcome != "ok" || job == "" || !strings.Contains(started.text(), "background") {
		c.t.Fatalf("shell in the background answered %q (%s), want ok naming the job", started.text(), started.Outcome)
	}
	return job
}

func TestABackgroundCommandIsAJobTheOwnerSeesAndCanStop(t *testing.T) {
	t.Parallel()

	r := connect(t)
	activity := r.owner.Watch("activity.watch", params{})
	parent := r.start("go", nil)
	job := parent.backgrounds("echo started; sleep 600")

	shown := waitForJob(activity, job, func(record) bool { return true })
	if shown.App != "job" || shown.State != "working" || shown.Chat != parent.Chat || len(shown.Actions) != 1 || shown.Actions[0].ID != "stop" {
		t.Errorf("the owner sees the job as %+v, want a working job of the chat that can be stopped", shown)
	}

	listed := r.owner.First("terminals.watch", params{"chat": parent.Chat}).Decode[[]terminal]("terminals")
	if !slices.ContainsFunc(listed, func(term terminal) bool { return term.ID == job }) {
		t.Errorf("the chat's terminals are %+v, want the job among them", listed)
	}

	r.owner.Call("activity.act", params{"id": job, "action": "stop"}).AssertOK()
	ended := waitForJob(activity, job, func(r record) bool { return r.State != "working" })
	if ended.State != "error" || len(ended.Actions) != 0 {
		t.Errorf("the job the owner stopped shows %+v, want an error record with nothing left to do", ended)
	}
}

func TestAJobOutlivesItsRunAndTheJobToolReadsAndStopsIt(t *testing.T) {
	t.Parallel()

	r := connect(t)
	activity := r.owner.Watch("activity.watch", params{})
	first := r.start("go", nil)
	job := first.backgrounds("echo ready; sleep 600")
	first.Finish()

	r.owner.Call("chats.send", params{"chat": first.Chat, "id": nytetest.NewID("entry"), "text": "how is it going?"}).AssertOK()
	later := r.next()

	read := later.used("job", params{"id": job})
	if read.Outcome != "ok" || !strings.Contains(read.text(), "is running") || !strings.Contains(read.text(), "ready") {
		t.Errorf("job answered %q (%s) after the run that started it ended, want it running with its output", read.text(), read.Outcome)
	}

	stopped := later.used("job", params{"id": job, "stop": true})
	if stopped.Outcome != "ok" || !strings.Contains(stopped.text(), "exited") {
		t.Errorf("job with stop answered %q (%s), want it to say the job exited", stopped.text(), stopped.Outcome)
	}

	waitForJob(activity, job, func(r record) bool { return r.State != "working" })

	stranger := r.start("someone else", nil)
	if got := stranger.used("job", params{"id": job}); got.Outcome != "error" || !strings.Contains(got.text(), "has no job") {
		t.Errorf("another chat reading the job answered %q (%s), want an error saying it has no such job", got.text(), got.Outcome)
	}
}

func TestAJobThatEndsReportsToItsChatAndStartsARun(t *testing.T) {
	t.Parallel()

	hold := mkfifo(t)
	r := connect(t)
	first := r.start("go", nil)
	command := "read go < " + hold + "; echo built; exit 3"
	job := first.backgrounds(command)
	first.Finish()

	release(t, hold)

	again := r.next()
	if again.Chat != first.Chat {
		t.Fatalf("the engine claimed a run of %s, want one of %s, whose job ended", again.Chat, first.Chat)
	}
	told := again.Decode[[]struct {
		Message struct {
			Job   jobTold `json:"job"`
			End   string  `json:"end"`
			Parts []struct {
				Text string `json:"text"`
			} `json:"parts"`
		} `json:"message"`
	}]("history")
	last := told[len(told)-1].Message
	if last.Job.ID != job || last.Job.Command != command || last.End != "failed" || !strings.Contains(last.Parts[0].Text, "Exited with code 3.") || !strings.Contains(last.Parts[0].Text, "built") {
		t.Errorf("the run starts from %+v, want job %s's report, failed, with its exit code and output", last, job)
	}
}

func TestAJobThatEndsAfterItsSubagentsTurnStartsARunThatReports(t *testing.T) {
	t.Parallel()

	hold := mkfifo(t)
	r := connect(t)
	parent := r.start("go", nil)
	_, child := parent.delegates("build it")
	child.backgrounds("read go < " + hold + "; echo built")
	child.Reply("the build is running")
	child.Finish()
	parent.Finish()
	told := r.next()
	told.Reply("waiting for the build")
	told.Finish()

	release(t, hold)

	again := r.next()
	if again.Chat != child.Chat {
		t.Fatalf("the engine claimed a run of %s, want one of the subagent %s, whose job ended", again.Chat, child.Chat)
	}
	again.Reply("the build passed")
	again.Finish()

	if got := reports(parent.read(), child.Chat); got != 2 {
		t.Errorf("the parent holds %d reports from the subagent, want 2: the one of its first run and the one after its job ended", got)
	}
	if woke := r.next(); woke.Chat != parent.Chat {
		t.Errorf("the report started a run in %s, want the parent %s", woke.Chat, parent.Chat)
	}
}

func TestAJobsReportWaitsInAChatTheOwnerStoppedAndAStoppedJobSendsNone(t *testing.T) {
	t.Parallel()

	hold := mkfifo(t)
	r := connect(t)
	activity := r.owner.Watch("activity.watch", params{})
	parent := r.start("go", nil)
	stopped := parent.backgrounds("sleep 600")
	ends := parent.backgrounds("read go < " + hold)
	parent.used("job", params{"id": stopped, "stop": true})
	waitForJob(activity, stopped, func(r record) bool { return r.State != "working" })

	stopping := r.owner.Watch("runs.stop", params{"chat": parent.Chat, "run": parent.ID})
	parent.End()
	stopping.End().AssertOK()
	release(t, hold)

	r.owner.Watch("turns.watch", params{"chat": parent.Chat}).Until(func(j *nytetest.JSON) bool {
		waiting := j.Decode[[]struct {
			Job jobTold `json:"job"`
		}]("inbox")
		if len(waiting) == 0 {
			return false
		}
		if len(waiting) != 1 || waiting[0].Job.ID != ends {
			t.Errorf("the chat's inbox holds %+v, want only the report of %s", waiting, ends)
		}
		j.Equals("chat.held", true).Count("runs", 1)
		return true
	})
}

func TestAChatIsToldOnceThatARestartEndedItsJob(t *testing.T) {
	t.Parallel()

	r := connect(t)
	first := r.start("go", nil)
	job := first.backgrounds("echo ready; sleep 600")
	first.Finish()

	r.app.Restart()
	r.engine = enginetest.New(r.app)

	told := r.next()
	seen := told.read()
	last := seen.Turns[len(seen.Turns)-1]
	if told.Chat != first.Chat || last.End != "stopped" || !strings.Contains(last.Text, job) || !strings.Contains(last.Text, "The Nyte server restarted") {
		t.Errorf("after the restart chat %s was told %+v, want %s told that %s ended with the server", told.Chat, last, first.Chat, job)
	}
	if got := told.used("job", params{"id": job}); got.Outcome != "ok" || !strings.Contains(got.text(), "ended when the Nyte server restarted") {
		t.Errorf("job answered %q (%s) after a restart, want it to say the restart ended the job", got.text(), got.Outcome)
	}
	told.Finish()

	r.app.Restart()

	if again := r.app.Owner().Call("chats.read", params{"chat": first.Chat}).Decode[chatRead](""); len(again.Runs) != 2 || len(again.Inbox) != 0 {
		t.Errorf("after another restart the chat has %d runs and %+v waiting, want the 2 it had and nothing", len(again.Runs), again.Inbox)
	}
}

func TestABackgroundCommandThatEndsAtOnceAnswersLikeShell(t *testing.T) {
	t.Parallel()

	r := connect(t)
	parent := r.start("go", nil)
	got := parent.used("shell", params{"command": "echo quick; exit 3", "background": true})
	if got.Outcome != "error" || !strings.Contains(got.text(), "quick") || !strings.Contains(got.text(), "Exit code 3.") {
		t.Errorf("a background command that ended at once answered %q (%s), want its output and exit code as shell gives them", got.text(), got.Outcome)
	}
}

func TestAJobEndedAtItsTimeLimitReportsToItsChat(t *testing.T) {
	t.Parallel()

	r := connect(t)
	first := r.start("go", nil)
	first.used("shell", params{"command": "sleep 600", "background": true, "timeout": 2})
	first.Finish()

	told := r.next().Decode[[]struct {
		Message message `json:"message"`
	}]("history")
	if last := told[len(told)-1].Message; !strings.Contains(last.text(), "Ended at its time limit.") {
		t.Errorf("the run starts from %q, want the report that the job ended at its time limit", last.text())
	}
}
