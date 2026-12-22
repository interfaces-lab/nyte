package broker_test

import (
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

func TestAJobTheServerEndedIsStillTheChatsAfterARestart(t *testing.T) {
	t.Parallel()

	r := connect(t)
	first := r.start("go", nil)
	job := first.backgrounds("echo ready; sleep 600")
	first.Finish()

	r.app.Restart()
	r.engine = enginetest.New(r.app)

	r.owner.Call("chats.send", params{"chat": first.Chat, "id": nytetest.NewID("entry"), "text": "how is it going?"}).AssertOK()

	if got := r.next().used("job", params{"id": job}); got.Outcome != "ok" || !strings.Contains(got.text(), "the Nyte server has restarted since") {
		t.Errorf("job answered %q (%s) after a restart, want it to say the restart ended the job", got.text(), got.Outcome)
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
