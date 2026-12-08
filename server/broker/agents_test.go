package broker_test

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"log/slog"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/app"
	"github.com/interfaces-lab/nyte/server/client"
	"github.com/interfaces-lab/nyte/server/connections"
)

type rig struct {
	t      *testing.T
	owner  *client.Client
	engine *client.Client
	runs   chan claimedRun
}

type claimedRun struct {
	Run  run      `json:"run"`
	Chat chatInfo `json:"chat"`
}

type claim struct {
	r    *rig
	chat string
	run  string
}

func connect(t *testing.T) *rig {
	t.Helper()

	sockets, err := os.MkdirTemp("/tmp", "nb-") //nolint:usetesting // t.TempDir is too long for a Unix socket path.
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = os.RemoveAll(sockets) })

	server, err := app.New(t.Context(), app.Options{Version: "test", Build: "test", Database: filepath.Join(t.TempDir(), "nyte.db"), Workspace: t.TempDir(), Stop: func() {}})
	if err != nil {
		t.Fatal(err)
	}

	log := slog.New(slog.NewTextHandler(t.Output(), &slog.HandlerOptions{Level: slog.LevelWarn}))
	ownerSocket, engineSocket := filepath.Join(sockets, "o"), filepath.Join(sockets, "e")
	serving, stopServing := context.WithCancel(context.Background())
	served := make(chan error, 1)

	go func() {
		served <- connections.Serve(serving, server.API, log,
			connections.Socket{Path: ownerSocket, Admit: connections.Owner},
			connections.Socket{Path: engineSocket, Admit: connections.Engine})
	}()

	t.Cleanup(func() {
		stopServing()

		if err := errors.Join(<-served, server.Close()); err != nil {
			t.Errorf("the server stopped with %v", err)
		}
	})

	dial := func(socket string) *client.Client {
		deadline := time.Now().Add(10 * time.Second)

		for {
			c, err := client.Dial(t.Context(), socket)
			if err == nil {
				t.Cleanup(func() { _ = c.Close() })

				return c
			}

			if time.Now().After(deadline) {
				t.Fatalf("the server never listened on %s: %v", socket, err)
			}

			time.Sleep(time.Millisecond)
		}
	}

	r := &rig{t: t, owner: dial(ownerSocket), engine: dial(engineSocket), runs: make(chan claimedRun, 16)}
	r.claimNext()

	return r
}

func (r *rig) claimNext() {
	go func() {
		claimed := false

		_ = r.engine.Stream(r.t.Context(), "runs.claim", params{"wait": true}, func(event jsontext.Value) error {
			var got claimedRun
			if err := json.Unmarshal(event, &got); err != nil {
				return err
			}

			if !claimed {
				claimed = true
				r.claimNext()
			}

			r.runs <- got

			return nil
		}, nil)
	}()
}

func (r *rig) claimed() claim {
	r.t.Helper()

	select {
	case got := <-r.runs:
		return claim{r: r, chat: got.Chat.ID, run: got.Run.ID}
	case <-time.After(30 * time.Second):
		r.t.Fatal("no run was queued for the engine within 30s")

		return claim{}
	}
}

func (r *rig) call(caller *client.Client, method string, input params, result any) {
	r.t.Helper()

	if err := caller.Call(r.t.Context(), method, input, result); err != nil {
		r.t.Fatalf("%s %v: %v", method, input, err)
	}
}

func (r *rig) start(text string) claim {
	r.t.Helper()

	made := newID("chat")
	r.call(r.owner, "chats.create", params{"id": made}, nil)
	r.call(r.owner, "chats.send", params{"chat": made, "id": newID("entry"), "text": text}, nil)

	return r.claimed()
}

func (c claim) uses(tool string, input params) <-chan message {
	c.r.t.Helper()

	call := newID("call")
	c.r.call(c.r.engine, "runs.append", params{"run": c.run, "id": newID("entry"), "parts": []params{toolCall(call, tool, input)}}, nil)

	done := make(chan message, 1)

	go func() {
		var got result
		if err := c.r.engine.Call(c.r.t.Context(), "tools.call", params{"run": c.run, "call": call}, &got); err != nil {
			got.Entry.Message.Outcome, got.Entry.Message.Parts = "refused", []struct {
				Text string `json:"text"`
			}{{Text: err.Error()}}
		}

		done <- got.Entry.Message
	}()

	return done
}

func (c claim) used(tool string, input params) message {
	c.r.t.Helper()

	return <-c.uses(tool, input)
}

func (c claim) says(text string) {
	c.r.t.Helper()

	c.r.call(c.r.engine, "runs.append", params{"run": c.run, "id": newID("entry"), "parts": []params{{"type": "text", "text": text}}}, nil)
}

func (c claim) finishes() {
	c.r.t.Helper()

	c.r.call(c.r.engine, "runs.finish", params{"run": c.run}, nil)
}

func (c claim) read(chat string) chatRead {
	c.r.t.Helper()

	var read chatRead
	c.r.call(c.r.owner, "chats.read", params{"chat": chat}, &read)

	return read
}

var startedIn = regexp.MustCompile(`chat_[0-9a-f-]{36}`)

func (c claim) delegates(task string) (string, claim) {
	c.r.t.Helper()

	started := c.used("delegate", params{"task": task, "background": true})
	child := startedIn.FindString(started.text())

	if started.Outcome != "ok" || child == "" {
		c.r.t.Fatalf("delegate answered %q (%s), want the subagent's chat", started.text(), started.Outcome)
	}

	return child, c.r.claimed()
}

func reportsFrom(read chatRead, child string) []string {
	var reports []string

	for _, waiting := range read.Inbox {
		if waiting.From == child {
			reports = append(reports, waiting.Text)
		}
	}

	return reports
}

func TestSendGivesASubagentMoreWorkAndAwaitTakesItsReport(t *testing.T) {
	t.Parallel()

	r := connect(t)
	parent := r.start("go")
	child, first := parent.delegates("look around")

	first.says("found three files")
	first.finishes()

	sent := parent.used("send", params{"chat": child, "text": "now read the second one"})
	if sent.Outcome != "ok" {
		t.Fatalf("send answered %q (%s), want ok", sent.text(), sent.Outcome)
	}

	second := r.claimed()
	if second.chat != child {
		t.Fatalf("the run after send is in %s, want the subagent's chat %s", second.chat, child)
	}

	awaited := parent.uses("await", params{"chat": child})

	second.says("the second one is the config")
	second.finishes()

	if got := <-awaited; got.Outcome != "ok" || got.text() != "the second one is the config" {
		t.Errorf("await answered %q (%s), want the second run's report", got.text(), got.Outcome)
	}

	if reports := reportsFrom(parent.read(parent.chat), child); len(reports) != 1 || reports[0] != "found three files" {
		t.Errorf("the parent's inbox holds the reports %q, want only the first: the one await took doesn't arrive again", reports)
	}
}

func TestAnAwaitThatTimesOutLeavesTheReportToArriveAsAMessage(t *testing.T) {
	t.Parallel()

	r := connect(t)
	parent := r.start("go")
	child, busy := parent.delegates("take your time")

	waited := parent.used("await", params{"chat": child, "timeout": 1})
	if waited.Outcome != "ok" || !strings.Contains(waited.text(), "still working") {
		t.Errorf("await answered %q (%s), want ok saying it is still working", waited.text(), waited.Outcome)
	}

	busy.says("done at last")
	busy.finishes()

	if reports := reportsFrom(parent.read(parent.chat), child); len(reports) != 1 || reports[0] != "done at last" {
		t.Errorf("the parent's inbox holds the reports %q, want the report that arrived after the await gave up", reports)
	}
}

func TestStopEndsASubagentsRunWithoutAReport(t *testing.T) {
	t.Parallel()

	r := connect(t)
	parent := r.start("go")
	child, _ := parent.delegates("run forever")

	stopped := parent.used("stop", params{"chat": child})
	if stopped.Outcome != "ok" {
		t.Fatalf("stop answered %q (%s), want ok", stopped.text(), stopped.Outcome)
	}

	read := parent.read(child)
	if last := read.Runs[len(read.Runs)-1]; last.Status != "stopped" {
		t.Errorf("the subagent's run is %s once stop answered, want stopped", last.Status)
	}

	if reports := reportsFrom(parent.read(parent.chat), child); len(reports) != 0 {
		t.Errorf("the parent's inbox holds the reports %q from a subagent it stopped, want none", reports)
	}
}

func TestReadAgentShowsTheSubagentsTranscript(t *testing.T) {
	t.Parallel()

	r := connect(t)
	parent := r.start("go")
	child, busy := parent.delegates("count the files")

	busy.says("there are 42 files")

	got := parent.used("read_agent", params{"chat": child})
	if got.Outcome != "ok" || !strings.Contains(got.text(), "count the files") || !strings.Contains(got.text(), "there are 42 files") {
		t.Errorf("read_agent answered %q (%s), want the task and what the subagent said", got.text(), got.Outcome)
	}
}

func TestAChatReachesOnlyTheSubagentsItStarted(t *testing.T) {
	t.Parallel()

	r := connect(t)
	stranger := r.start("someone else")
	parent := r.start("go")

	for _, tool := range []string{"send", "await", "read_agent", "stop"} {
		input := params{"chat": stranger.chat}
		if tool == "send" {
			input["text"] = "hi"
		}

		if got := parent.used(tool, input); got.Outcome != "error" || !strings.Contains(got.text(), "isn't a subagent") {
			t.Errorf("%s on another chat answered %q (%s), want an error saying it isn't a subagent of this chat", tool, got.text(), got.Outcome)
		}
	}
}

func TestStoppingTheRunThatSentWorkStopsTheSubagent(t *testing.T) {
	t.Parallel()

	r := connect(t)
	first := r.start("go")
	child, busy := first.delegates("look around")

	busy.finishes()
	first.finishes()

	r.call(r.owner, "chats.send", params{"chat": first.chat, "id": newID("entry"), "text": "again"}, nil)

	later := r.claimed()
	later.used("send", params{"chat": child, "text": "keep going"})

	r.claimed()
	r.call(r.owner, "runs.stop", params{"chat": later.chat, "run": later.run}, nil)

	read := later.read(child)
	if last := read.Runs[len(read.Runs)-1]; last.Status != "stopped" {
		t.Errorf("the subagent's run is %s once the run that sent it work stopped, want stopped", last.Status)
	}
}
