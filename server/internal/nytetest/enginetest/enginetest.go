package enginetest

import (
	"slices"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/nytetest"
)

type Engine struct {
	*nytetest.Client

	t     testing.TB
	owner *nytetest.Client
}

func New(app *nytetest.App) *Engine {
	app.T().Helper()

	return &Engine{Client: app.Engine().Dial(), t: app.T(), owner: app.Owner()}
}

func (e *Engine) Claim() *Run {
	e.t.Helper()

	return e.hold(e.Watch("runs.claim", nytetest.Params{"wait": true}))
}

func (e *Engine) Continue(chat, after string) *Run {
	e.t.Helper()

	return e.hold(e.Watch("runs.continue", nytetest.Params{"chat": chat, "after": after}))
}

func (e *Engine) Delegate(params nytetest.Params) *Run {
	e.t.Helper()

	return e.hold(e.Watch("runs.delegate", params))
}

func (e *Engine) hold(claim *nytetest.Stream) *Run {
	e.t.Helper()

	claimed := claim.Next()
	named := claimed.Decode[struct {
		Run  identified `json:"run"`
		Chat identified `json:"chat"`
	}]("")

	return &Run{JSON: claimed, ID: named.Run.ID, Chat: named.Chat.ID, engine: e, claim: claim}
}

type Run struct {
	*nytetest.JSON

	ID   string
	Chat string

	engine *Engine
	claim  *nytetest.Stream
}

func (r *Run) Call(method string, params nytetest.Params) *nytetest.Result {
	r.engine.t.Helper()

	params["run"] = r.ID

	return r.engine.Call(method, params)
}

func (r *Run) Watch(method string, params nytetest.Params) *nytetest.Stream {
	r.engine.t.Helper()

	params["run"] = r.ID

	return r.engine.Watch(method, params)
}

func (r *Run) Append(parts ...nytetest.Params) *nytetest.Result {
	r.engine.t.Helper()

	return r.Call("runs.append", nytetest.Params{"id": nytetest.NewID("entry"), "parts": parts})
}

func (r *Run) Reply(text string) string {
	r.engine.t.Helper()

	entry := nytetest.NewID("entry")
	r.Call("runs.append", nytetest.Params{"id": entry, "parts": []nytetest.Params{Text(text)}}).AssertOK()

	return entry
}

func (r *Run) Respond(call, text string) {
	r.engine.t.Helper()

	r.Call("runs.result", nytetest.Params{"call": call, "text": text}).AssertOK()
}

func (r *Run) Progress(item, kind, text string) {
	r.engine.t.Helper()

	r.Call("runs.progress", nytetest.Params{"item": item, "kind": kind, "text": text}).AssertOK()
}

func (r *Run) Finish() *nytetest.JSON {
	r.engine.t.Helper()

	return r.finish(nytetest.Params{})
}

func (r *Run) Fail(why string) *nytetest.JSON {
	r.engine.t.Helper()

	return r.finish(nytetest.Params{"error": why})
}

func (r *Run) finish(params nytetest.Params) *nytetest.JSON {
	r.engine.t.Helper()

	finished := r.Call("runs.finish", params).JSON()
	r.End().JSON().Equals("run.id", r.ID)

	return finished
}

func (r *Run) Drop() {
	r.engine.t.Helper()

	following := r.engine.owner.Watch("turns.watch", nytetest.Params{"chat": r.Chat})
	defer following.Cancel()

	r.claim.Cancel()
	r.claim.End()

	following.Until(func(j *nytetest.JSON) bool {
		return slices.ContainsFunc(j.Decode[[]ended]("runs"), func(run ended) bool { return run.ID == r.ID && run.EndedAt != "" })
	})
}

type identified struct {
	ID string `json:"id"`
}

type ended struct {
	ID      string `json:"id"`
	EndedAt string `json:"ended_at"`
}

func (r *Run) End() *nytetest.Result {
	r.engine.t.Helper()

	return r.claim.End()
}

func Text(text string) nytetest.Params {
	return nytetest.Params{"type": "text", "text": text}
}

func ToolCall(id, tool string, input any) nytetest.Params {
	return nytetest.Params{"type": "tool_call", "id": id, "name": tool, "input": input}
}
