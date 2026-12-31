package broker_test

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest/enginetest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest/extensiontest"
)

func scriptTools() []params {
	text := params{"type": "object", "properties": params{"text": params{"type": "string"}}}
	return []params{
		{"name": "script", "title": "Script", "kind": "script", "description": "Run a script.", "input": params{"type": "object", "properties": params{"code": params{"type": "string"}}}},
		{"name": "echo", "title": "Echo", "subject": "text", "description": "Say text back.", "input": text},
		{"name": "stuck", "title": "Stuck", "description": "Never answer.", "input": text},
	}
}

type scripted struct {
	app    *nytetest.App
	ext    *extensiontest.Extension
	run    *enginetest.Run
	called *nytetest.Stream
	script *extensiontest.Call
	turn   string
}

func runScript(t *testing.T, folder string) *scripted {
	t.Helper()
	app := nytetest.New(t)
	ext := extensiontest.Register(app, params{"name": "scripts", "tools": scriptTools()}).
		Respond("echo", func(c *extensiontest.Call) any { return params{"output": "echo " + c.String("input.text")} })

	chat := nytetest.NewID("chat")
	create := params{"id": chat}
	if folder != "" {
		create["folder"] = folder
	}
	app.Owner().Call("chats.create", create).AssertOK()
	app.Owner().Call("chats.send", params{"chat": chat, "id": nytetest.NewID("entry"), "text": "go"}).AssertOK()
	run := enginetest.New(app).Claim()
	run.Append(enginetest.ToolCall("c1", "script", params{"code": "return 1"})).AssertOK()
	called := run.Watch("tools.call", params{"call": "c1"})

	return &scripted{
		app:    app,
		ext:    ext,
		run:    run,
		called: called,
		script: ext.Await("script"),
		turn:   app.Owner().Call("chats.read", params{"chat": chat}).String("turns.0.id"),
	}
}

func (s *scripted) nest(name string, input params) *nytetest.Result {
	return s.ext.Client().Call("tools.nest", params{"run": s.run.ID, "parent": "c1", "name": name, "input": input})
}

func (s *scripted) work() *nytetest.JSON {
	return s.app.Owner().Call("work.list", params{"chat": s.run.Chat, "turn": s.turn}).JSON()
}

func TestAToolRunInsideACallShowsAsItsCall(t *testing.T) {
	t.Parallel()
	s := runScript(t, "")

	s.nest("echo", params{"text": "hi"}).JSON().
		Equals("call", "c1:0").
		Equals("output", "echo hi").
		Equals("outcome", "ok")

	call := params{"id": "c1:0", "name": "echo", "label": "echo hi", "tool": params{"kind": "other", "title": "Echo", "extension": "scripts"}, "input": params{"text": "hi"}, "outcome": "ok"}
	shown := func(work *nytetest.JSON) {
		t.Helper()
		work.Count("steps", 1).
			Equals("steps.0.tool.kind", "script").
			Count("steps.0.calls", 1).
			Scope("steps.0.calls.0", func(row *nytetest.JSON) {
				for key, want := range call {
					row.Equals(key, want)
				}
			}).
			Missing("steps.0.more_calls")
	}
	shown(s.work().Missing("steps.0.result"))

	s.script.Answer(params{"output": "done"})
	s.called.End().JSON().
		Equals("entry.message.parts.0.text", "done").
		Count("entry.message.calls", 1).
		Equals("entry.message.calls.0.id", "c1:0").
		Equals("entry.message.calls.0.outcome", "ok").
		Equals("entry.message.calls.0.text", "echo hi")
	s.run.Finish()

	s.app.Restart()
	extensiontest.Register(s.app, params{"name": "scripts", "tools": scriptTools()})
	shown(s.work().Has("steps.0.result"))
}

func TestTheChatShowsACallMadeInsideARunningToolAsItIsMade(t *testing.T) {
	t.Parallel()
	s := runScript(t, "")
	following := s.app.Owner().Watch("turns.watch", params{"chat": s.run.Chat})

	count := func(j *nytetest.JSON, path string) int { return len(j.Decode[[]any](path)) }

	following.Until(func(j *nytetest.JSON) bool { return count(j, "turns.0.steps") == 1 }).
		Equals("turns.0.steps.0.key", "call:c1").
		Missing("turns.0.steps.0.calls")

	s.nest("echo", params{"text": "hi"}).AssertOK()

	called := func(j *nytetest.JSON) []map[string]any {
		return j.Decode[[]map[string]any]("turns.0.steps.0.calls")
	}
	following.Until(func(j *nytetest.JSON) bool { return len(called(j)) == 1 && called(j)[0]["outcome"] == "ok" }).
		Equals("turns.0.steps.0.calls.0.id", "c1:0").
		Equals("turns.0.steps.0.calls.0.label", "echo hi")
}

func TestANestedCallIsRefusedOutsideItsParent(t *testing.T) {
	t.Parallel()
	s := runScript(t, "")

	s.nest("echo", params{"text": "a"}).AssertOK()
	nest := func(caller *nytetest.Client, run, parent string) *nytetest.Result {
		return caller.Call("tools.nest", params{"run": run, "parent": parent, "name": "echo", "input": params{"text": "b"}})
	}

	nest(s.ext.Client(), s.run.ID, "c9").AssertCode(api.CodeNotFound)
	nest(s.app.Engine().Dial(), s.run.ID, "c1").AssertCode(api.CodeDenied)

	inner := s.ext.Client().Watch("tools.nest", params{"run": s.run.ID, "parent": "c1", "name": "stuck", "input": params{}})
	waiting := s.ext.Await("stuck")
	nest(s.ext.Client(), s.run.ID, "c1:1").AssertCode(api.CodeConflict)
	s.run.Call("tools.nest", params{"parent": "c1:1", "name": "echo", "input": params{}}).AssertCode(api.CodeConflict)
	waiting.Answer(params{"output": "late"})
	inner.End().JSON().Equals("call", "c1:1").Equals("outcome", "ok")

	other := s.app.Owner()
	chat := nytetest.NewID("chat")
	other.Call("chats.create", params{"id": chat}).AssertOK()
	other.Call("chats.send", params{"chat": chat, "id": nytetest.NewID("entry"), "text": "go"}).AssertOK()
	second := enginetest.New(s.app).Claim()
	second.Append(enginetest.ToolCall("c2", "shell", params{"command": "true"})).AssertOK()
	second.Call("tools.nest", params{"parent": "c1", "name": "echo", "input": params{}}).AssertCode(api.CodeNotFound)

	s.script.Answer(params{"output": "done"})
	s.called.End().JSON().Count("entry.message.calls", 2)
	nest(s.ext.Client(), s.run.ID, "c1").AssertCode(api.CodeNotFound)
	s.run.Call("tools.nest", params{"parent": "c1", "name": "echo", "input": params{}}).AssertCode(api.CodeNotFound)
}

func TestStoppingARunEndsAScriptsNestedCalls(t *testing.T) {
	t.Parallel()
	s := runScript(t, "")
	frames := s.app.Owner().Watch("turns.watch", params{"chat": s.run.Chat})

	hold := mkfifo(t)
	shell := s.ext.Client().Watch("tools.nest", params{"run": s.run.ID, "parent": "c1", "name": "shell", "input": params{"command": "sleep 600 > '" + hold + "' & wait"}})
	child, err := os.Open(hold)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = child.Close() }()

	s.app.Owner().Watch("runs.stop", params{"chat": s.run.Chat, "run": s.run.ID})
	s.script.AwaitCancel()
	s.script.Answer(errors.New("canceled"))
	frames.Until(func(frame *nytetest.JSON) bool {
		runs := frame.Decode[[]run]("runs")
		return len(runs) > 0 && runs[0].Status == "stopped"
	})
	if alive, err := held(child); alive || err != nil {
		t.Errorf("when the run read stopped, the nested shell's process still held its output open (%v)", err)
	}

	shell.End().JSON().Equals("call", "c1:0").Equals("outcome", "stopped")
	s.called.End().JSON().
		Equals("entry.message.outcome", "stopped").
		Equals("entry.message.calls.0.name", "shell").
		Equals("entry.message.calls.0.outcome", "stopped")
}

func TestEndingAScriptStopsItsWaitButLeavesItsSubagentWorking(t *testing.T) {
	t.Parallel()

	s := runScript(t, "")
	waited := s.run.Watch("tools.nest", params{"parent": "c1", "name": "delegate", "input": params{"task": "look around"}})
	child := enginetest.New(s.app).Claim()
	s.app.Owner().Watch("turns.watch", params{"chat": s.run.Chat}).Until(func(j *nytetest.JSON) bool {
		return strings.HasPrefix(waitingOn(j, s.run.ID), child.Chat+" ")
	})
	s.script.Answer(params{"output": "done"})
	waited.End().JSON().Equals("outcome", "stopped")
	s.called.End().JSON().Equals("entry.message.calls.0.outcome", "stopped")

	child.Reply("found it")
	child.Finish()
	s.app.Owner().Call("chats.read", params{"chat": s.run.Chat}).JSON().
		Count("inbox", 1).Equals("inbox.0.from", child.Chat).Equals("inbox.0.text", "found it")
}

func TestAnEditInsideAScriptIsTheScripts(t *testing.T) {
	t.Parallel()
	folder := realTempDir(t)
	if err := os.WriteFile(filepath.Join(folder, "a.txt"), []byte("one\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	s := runScript(t, folder)

	s.nest("edit", params{"path": "a.txt", "old": "one", "new": "two"}).JSON().Equals("outcome", "ok")
	s.script.Answer(params{"output": "edited"})
	s.called.End().JSON().
		Count("entry.message.edits", 1).
		Equals("entry.message.edits.0.path", filepath.Join(folder, "a.txt"))
	s.run.Finish()

	s.work().
		Equals("steps.0.calls.0.name", "edit").
		Count("steps.0.edits", 1).
		Equals("steps.0.edits.0.added", 1).
		Equals("steps.0.edits.0.removed", 1)
	s.app.Owner().Call("chats.read", params{"chat": s.run.Chat}).JSON().
		Count("runs.0.changes.files", 1).
		Where("runs.0.changes.files.0.path", func(path string) bool { return strings.HasSuffix(path, "a.txt") })
}

func TestAScriptThatOutlivesItsRunKeepsItsCalls(t *testing.T) {
	t.Parallel()
	s := runScript(t, "")

	s.nest("echo", params{"text": "first"}).AssertOK()
	stuck := s.ext.Client().Watch("tools.nest", params{"run": s.run.ID, "parent": "c1", "name": "stuck", "input": params{"text": "second"}})
	s.ext.Await("stuck")

	stopping := s.app.Owner().Watch("runs.stop", params{"chat": s.run.Chat, "run": s.run.ID})
	s.app.Clock().Pass(10 * time.Second)
	stopping.End().AssertCode(api.CodeConflict)
	s.app.Owner().Call("runs.stop", params{"chat": s.run.Chat, "run": s.run.ID, "force": true}).AssertOK()

	stuck.End().JSON().Equals("call", "c1:1").Equals("outcome", "unknown")
	s.run.End()
	read := s.app.Owner().Call("entries.read", params{"chat": s.run.Chat, "entry": s.work().String("steps.0.result")}).JSON()
	read.Equals("entry.message.outcome", "unknown").
		Count("entry.message.calls", 2).
		Equals("entry.message.calls.0.outcome", "ok").
		Equals("entry.message.calls.0.text", "echo first").
		Equals("entry.message.calls.1.name", "stuck").
		Equals("entry.message.calls.1.outcome", "unknown")
}

func TestTheModelNeverSeesNestedCalls(t *testing.T) {
	t.Parallel()
	s := runScript(t, "")
	s.nest("echo", params{"text": "a"}).AssertOK()
	s.nest("echo", params{"text": "b"}).AssertOK()
	s.script.Answer(params{"output": "a and b"})
	s.called.End().JSON().Count("entry.message.calls", 2)
	s.run.Reply("Done.")
	s.run.Finish()

	s.app.Owner().Call("chats.send", params{"chat": s.run.Chat, "id": nytetest.NewID("entry"), "text": "again"}).AssertOK()
	next := enginetest.New(s.app).Claim()

	type part struct {
		Type string `json:"type"`
		ID   string `json:"id"`
	}
	var calls, results int
	for _, entry := range next.Decode[[]struct {
		Message struct {
			Role  string `json:"role"`
			Call  string `json:"call"`
			Parts []part `json:"parts"`
			Calls []any  `json:"calls"`
		} `json:"message"`
	}]("history") {
		for _, p := range entry.Message.Parts {
			if p.Type == "tool_call" {
				calls++
			}
		}
		if entry.Message.Role != "tool" {
			continue
		}
		results++
		if entry.Message.Call != "c1" || len(entry.Message.Parts) != 1 || entry.Message.Parts[0].Type != "text" || entry.Message.Calls != nil {
			t.Errorf("the claim's history has the script's result as %+v, want call c1 with one text part and no nested calls", entry.Message)
		}
	}
	if calls != 1 || results != 1 {
		t.Errorf("the claim's history has %d tool calls and %d results, want the script's one of each", calls, results)
	}
}

func TestABriefStepKeepsOnlyTheCallsInsideItThatDelegate(t *testing.T) {
	t.Parallel()
	s := runScript(t, "")

	s.nest("echo", params{"text": "hi"}).AssertOK()
	s.nest("delegate", params{"task": "look around", "background": true}).AssertOK()

	full := s.work().Count("steps.0.calls", 2)
	s.app.Owner().Call("work.list", params{"chat": s.run.Chat, "turn": s.turn, "brief": true}).JSON().
		Count("steps.0.calls", 1).
		Equals("steps.0.calls.0", full.Decode[params]("steps.0.calls.1")).
		Equals("steps.0.calls.0.tool.kind", "delegate").
		Has("steps.0.calls.0.child").
		Missing("steps.0.more_calls")
}
