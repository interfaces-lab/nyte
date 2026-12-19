// Package enginetest plays the engine for a [nytetest.App]: it claims runs on
// the engine's socket and writes them step by step, as a model's answers and
// the engine's own tools would, so a test says what the model did and asserts
// on what the server made of it:
//
//	engine := enginetest.New(app)
//	run := engine.Claim()
//	run.Append(enginetest.ToolCall("c1", "read", nytetest.Params{"path": "a.txt"})).AssertOK()
//	run.Respond("c1", "contents")
//	run.Reply("It says contents.")
//	run.Finish()
//
// Each Engine is a connection of its own, so only it can write the runs it
// claims. The app's Engine connection is a stranger to them.
package enginetest

import (
	"slices"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/nytetest"
)

// Engine is a connection on the engine's socket that claims runs and writes
// them. Its embedded Client makes any other call.
type Engine struct {
	*nytetest.Client

	t     testing.TB
	owner *nytetest.Client
}

// New connects a new engine to app, on a connection of its own.
func New(app *nytetest.App) *Engine {
	app.T().Helper()

	return &Engine{Client: app.Engine().Dial(), t: app.T(), owner: app.Owner()}
}

// Claim takes the oldest queued run, waiting for one to be queued, and holds
// it until the run ends or the claim is dropped.
func (e *Engine) Claim() *Run {
	e.t.Helper()

	return e.hold(e.Watch("runs.claim", nytetest.Params{"wait": true}))
}

// Continue starts a run on chat and holds it, as an engine does to record
// work it went on with by itself. The chat must be idle, and still end at the
// entry after.
func (e *Engine) Continue(chat, after string) *Run {
	e.t.Helper()

	return e.hold(e.Watch("runs.continue", nytetest.Params{"chat": chat, "after": after}))
}

// hold reads the first event of claim, which hands over the run, and returns
// the Run that holds it.
func (e *Engine) hold(claim *nytetest.Stream) *Run {
	e.t.Helper()

	claimed := claim.Next()
	named := claimed.Decode[struct {
		Run  identified `json:"run"`
		Chat identified `json:"chat"`
	}]("")

	return &Run{JSON: claimed, ID: named.Run.ID, Chat: named.Chat.ID, engine: e, claim: claim}
}

// Run is a run this engine holds. Its JSON is what the claim handed over: the
// run, its chat, its history, its model and its instructions.
type Run struct {
	*nytetest.JSON

	// ID is the run's ID, and Chat the ID of its chat.
	ID   string
	Chat string

	engine *Engine
	claim  *nytetest.Stream
}

// Call calls method about the run. It sets "run" in params to the run's ID,
// changing the map it was given.
func (r *Run) Call(method string, params nytetest.Params) *nytetest.Result {
	r.engine.t.Helper()

	params["run"] = r.ID

	return r.engine.Call(method, params)
}

// Watch makes a call about the run, as Call does, and follows it while the
// test goes on, such as tools.call while the server runs a tool.
func (r *Run) Watch(method string, params nytetest.Params) *nytetest.Stream {
	r.engine.t.Helper()

	params["run"] = r.ID

	return r.engine.Watch(method, params)
}

// Append writes a message from the model, made of parts, as a new entry.
func (r *Run) Append(parts ...nytetest.Params) *nytetest.Result {
	r.engine.t.Helper()

	return r.Call("runs.append", nytetest.Params{"id": nytetest.NewID("entry"), "parts": parts})
}

// Reply writes text from the model as a new entry and returns the entry's ID.
func (r *Run) Reply(text string) string {
	r.engine.t.Helper()

	entry := nytetest.NewID("entry")
	r.Call("runs.append", nytetest.Params{"id": entry, "parts": []nytetest.Params{Text(text)}}).AssertOK()

	return entry
}

// Respond records text as the result of the tool call call, which the engine
// ran itself.
func (r *Run) Respond(call, text string) {
	r.engine.t.Helper()

	r.Call("runs.result", nytetest.Params{"call": call, "text": text}).AssertOK()
}

// Progress shows what is being written before it is saved: text, thinking or
// a tool's output, under item.
func (r *Run) Progress(item, kind, text string) {
	r.engine.t.Helper()

	r.Call("runs.progress", nytetest.Params{"item": item, "kind": kind, "text": text}).AssertOK()
}

// Finish completes the run, waits for the claim to end, and returns the run
// as it was saved.
func (r *Run) Finish() *nytetest.JSON {
	r.engine.t.Helper()

	return r.finish(nytetest.Params{})
}

// Fail ends the run with the error why, as a model that gave up does, and
// returns the run as it was saved.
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

// Drop lets go of the claim before the run has ended, as an engine that
// crashed does, and waits until the server has ended the run.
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

// identified is the part of a claimed run or chat a Run names it by, read
// without the history the claim carries.
type identified struct {
	ID string `json:"id"`
}

// ended is the part of a run in a turns.watch event that says whether it has
// ended.
type ended struct {
	ID      string `json:"id"`
	EndedAt string `json:"ended_at"`
}

// End waits for the claim to answer, which it does once the run is asked to
// end.
func (r *Run) End() *nytetest.Result {
	r.engine.t.Helper()

	return r.claim.End()
}

// Text returns a text part of a message.
func Text(text string) nytetest.Params {
	return nytetest.Params{"type": "text", "text": text}
}

// ToolCall returns a part of a model's message that calls tool with input.
// id names the call, for Respond and the tool's result.
func ToolCall(id, tool string, input any) nytetest.Params {
	return nytetest.Params{"type": "tool_call", "id": id, "name": tool, "input": input}
}
