package broker_test

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"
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

func (r *rig) activity() func(what string, holds func([]record) bool) []record {
	seen, gone := make(chan []record, 64), make(chan error, 1)

	go func() {
		gone <- r.owner.Stream(r.t.Context(), "activity.watch", params{}, func(event jsontext.Value) error {
			var listed struct {
				Records []record `json:"records"`
			}

			if err := json.Unmarshal(event, &listed); err != nil {
				return err
			}

			seen <- listed.Records

			return nil
		}, nil)
	}()

	return func(what string, holds func([]record) bool) []record {
		r.t.Helper()

		for {
			select {
			case records := <-seen:
				if holds(records) {
					return records
				}
			case err := <-gone:
				r.t.Fatalf("activity.watch ended with %v before it showed %s", err, what)
			case <-time.After(30 * time.Second):
				r.t.Fatalf("activity.watch didn't show %s within 30s", what)
			}
		}
	}
}

func recordOf(job string) func([]record) *record {
	return func(records []record) *record {
		at := slices.IndexFunc(records, func(r record) bool { return r.ID == job })
		if at < 0 {
			return nil
		}

		return &records[at]
	}
}

type terminal struct {
	ID string `json:"id"`
}

var jobID = regexp.MustCompile(`term_[0-9a-f-]{36}`)

func (c claim) backgrounds(command string) string {
	c.r.t.Helper()

	started := c.used("shell", params{"command": command, "background": true})
	job := jobID.FindString(started.text())

	if started.Outcome != "ok" || job == "" || !strings.Contains(started.text(), "background") {
		c.r.t.Fatalf("shell in the background answered %q (%s), want ok naming the job", started.text(), started.Outcome)
	}

	return job
}

func TestABackgroundCommandIsAJobTheOwnerSeesAndCanStop(t *testing.T) {
	t.Parallel()

	r := connect(t)
	until := r.activity()
	parent := r.start("go")
	job := parent.backgrounds("echo started; sleep 600")
	find := recordOf(job)

	shown := find(until("the job working", func(records []record) bool { return find(records) != nil }))
	if shown.App != "job" || shown.State != "working" || shown.Chat != parent.chat || len(shown.Actions) != 1 || shown.Actions[0].ID != "stop" {
		t.Errorf("the owner sees the job as %+v, want a working job of the chat that can be stopped", *shown)
	}

	var listed struct {
		Terminals []terminal `json:"terminals"`
	}

	r.call(r.owner, "terminals.list", params{"chat": parent.chat}, &listed)

	if !slices.ContainsFunc(listed.Terminals, func(term terminal) bool { return term.ID == job }) {
		t.Errorf("the chat's terminals are %+v, want the job among them", listed.Terminals)
	}

	r.call(r.owner, "activity.act", params{"id": job, "action": "stop"}, nil)

	ended := find(until("the job ended", func(records []record) bool {
		got := find(records)

		return got != nil && got.State != "working"
	}))

	if ended.State != "error" || len(ended.Actions) != 0 {
		t.Errorf("the job the owner stopped shows %+v, want an error record with nothing left to do", *ended)
	}
}

func TestAJobOutlivesItsRunAndTheJobToolReadsAndStopsIt(t *testing.T) {
	t.Parallel()

	r := connect(t)
	until := r.activity()
	first := r.start("go")
	job := first.backgrounds("echo ready; sleep 600")

	first.finishes()
	r.call(r.owner, "chats.send", params{"chat": first.chat, "id": newID("entry"), "text": "how is it going?"}, nil)

	later := r.claimed()

	read := later.used("job", params{"id": job})
	if read.Outcome != "ok" || !strings.Contains(read.text(), "is running") || !strings.Contains(read.text(), "ready") {
		t.Errorf("job answered %q (%s) after the run that started it ended, want it running with its output", read.text(), read.Outcome)
	}

	stopped := later.used("job", params{"id": job, "stop": true})
	if stopped.Outcome != "ok" || !strings.Contains(stopped.text(), "exited") {
		t.Errorf("job with stop answered %q (%s), want it to say the job exited", stopped.text(), stopped.Outcome)
	}

	find := recordOf(job)
	until("the job no longer working", func(records []record) bool {
		got := find(records)

		return got != nil && got.State != "working"
	})

	stranger := r.start("someone else")
	if got := stranger.used("job", params{"id": job}); got.Outcome != "error" || !strings.Contains(got.text(), "has no job") {
		t.Errorf("another chat reading the job answered %q (%s), want an error saying it has no such job", got.text(), got.Outcome)
	}
}

func TestABackgroundCommandThatEndsAtOnceAnswersLikeShell(t *testing.T) {
	t.Parallel()

	r := connect(t)
	parent := r.start("go")

	got := parent.used("shell", params{"command": "echo quick; exit 3", "background": true})
	if got.Outcome != "error" || !strings.Contains(got.text(), "quick") || !strings.Contains(got.text(), "Exit code 3.") {
		t.Errorf("a background command that ended at once answered %q (%s), want its output and exit code as shell gives them", got.text(), got.Outcome)
	}
}
