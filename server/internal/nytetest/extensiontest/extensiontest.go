// Package extensiontest registers a fake extension with a [nytetest.App], over
// the API a real one uses: a connection on the engine's socket that serves
// the extension service and holds extensions.register open.
//
// Its tools and commands answer as the test says. A tool given no answer
// waits, so the test can drive the call it is running:
//
//	ext := extensiontest.Register(app, nytetest.Params{"name": "slow", "tools": []nytetest.Params{wait}})
//	... the engine calls the tool ...
//	call := ext.Await("wait")
//	call.Emit("half way")
//	call.Answer(nytetest.Params{"output": "done"})
package extensiontest

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/internal/nytetest"
)

// Extension is a registered fake extension. A call of a tool or command that
// has no Respond waits for the test to Answer it.
type Extension struct {
	t            testing.TB
	conn         *nytetest.Client
	registration *nytetest.Stream

	mu      sync.Mutex
	answers map[string]func(*Call) any
	calls   map[string][]*Call
	arrived chan struct{}
}

// Register registers an extension described by manifest, as
// extensions.register takes it, and waits until the server has taken it.
func Register(app *nytetest.App, manifest nytetest.Params) *Extension {
	app.T().Helper()

	e := &Extension{t: app.T(), answers: map[string]func(*Call) any{}, calls: map[string][]*Call{}, arrived: make(chan struct{})}
	e.conn = app.Engine().Serve(e.answer, "extension")
	e.registration = e.conn.Watch("extensions.register", manifest)
	e.registration.Next()

	return e
}

// Respond has the tool or command name answer every call with what answer
// returns for it: the result, or an error to refuse the call with. It returns
// e, so calls can chain.
func (e *Extension) Respond(name string, answer func(*Call) any) *Extension {
	e.mu.Lock()
	e.answers[name] = answer
	e.mu.Unlock()

	return e
}

// Hang has the tool name keep every call running until the server cancels it,
// and then refuse it, as an extension that doesn't finish does.
func (e *Extension) Hang(name string) *Extension {
	return e.Respond(name, func(c *Call) any {
		<-c.ctx.Done()

		return c.ctx.Err()
	})
}

// Await returns the next call of the tool or command name that the test
// hasn't taken, in the order the calls came, waiting for one when there is
// none. It fails the test when none comes within nytetest.Patience.
func (e *Extension) Await(name string) *Call {
	e.t.Helper()

	timeout := time.NewTimer(nytetest.Patience)
	defer timeout.Stop()

	for {
		e.mu.Lock()
		waiting, arrived := e.calls[name], e.arrived

		if len(waiting) > 0 {
			e.calls[name] = waiting[1:]
			e.mu.Unlock()

			return waiting[0]
		}

		e.mu.Unlock()

		select {
		case <-arrived:
		case <-timeout.C:
			e.t.Fatalf("%s wasn't called within %s", name, nytetest.Patience)
		}
	}
}

// Settings waits for the next settings the server sends the extension and
// returns them under "settings". The server sends them whenever the owner
// changes one.
func (e *Extension) Settings() *nytetest.JSON {
	e.t.Helper()

	return e.registration.Next()
}

// Cancel takes the extension away, as an extension that quits does, and
// returns how its registration ended.
func (e *Extension) Cancel() *nytetest.Result {
	e.t.Helper()
	e.registration.Cancel()

	return e.registration.End()
}

// End waits for the registration to end on its own, as when another
// registration takes the extension's name, and returns how it ended.
func (e *Extension) End() *nytetest.Result {
	e.t.Helper()

	return e.registration.End()
}

// Client returns the extension's connection.
func (e *Extension) Client() *nytetest.Client { return e.conn }

// answer serves the server's calls to the extension service. It files each
// call for Await, then answers it with the tool or command's Respond, or
// waits for the test to Answer it.
func (e *Extension) answer(ctx context.Context, method string, params jsontext.Value, emit func(any) error) (any, error) {
	var named struct {
		Tool    string `json:"tool"`
		Command string `json:"command"`
	}

	if err := json.Unmarshal(params, &named); err != nil {
		return nil, err
	}

	name := named.Tool
	if method == "extension.command" {
		name = named.Command
	}

	c := &Call{JSON: nytetest.NewJSON(e.t, method+"'s params", params), t: e.t, ctx: ctx, emit: emit, answered: make(chan any, 1), ended: make(chan struct{})}
	defer close(c.ended)

	e.mu.Lock()
	answer := e.answers[name]
	c.settled.Store(answer != nil)
	e.calls[name] = append(e.calls[name], c)
	close(e.arrived)
	e.arrived = make(chan struct{})
	e.mu.Unlock()

	var result any

	if answer != nil {
		result = answer(c)
	} else {
		select {
		case result = <-c.answered:
		case <-e.t.Context().Done():
			result = e.t.Context().Err()
		}
	}

	if err, ok := result.(error); ok {
		return nil, err
	}

	return result, nil
}

// Call is one call of a tool or a command. Its JSON is what the server
// called with. For a tool that is the extension, the tool, the run's chat, run
// and call, the input and the folder. For a command it is the command, its
// text and the chat.
type Call struct {
	*nytetest.JSON

	t        testing.TB
	ctx      context.Context
	emit     func(any) error
	answered chan any
	ended    chan struct{}

	// settled is set once a Respond or an Answer has answered the call.
	settled atomic.Bool
}

// Emit sends output to the server while the tool runs.
func (c *Call) Emit(output string) error {
	return c.emit(nytetest.Params{"output": output})
}

// Answer answers a call that no Respond answers, with its result or with an
// error to refuse it. It fails the test when the call was answered already,
// by an earlier Answer or by a Respond.
func (c *Call) Answer(result any) {
	c.t.Helper()

	if c.settled.Swap(true) {
		c.t.Fatalf("the call was answered already")
	}

	c.answered <- result
}

// AwaitCancel waits until the server cancels the call.
func (c *Call) AwaitCancel() {
	c.t.Helper()

	select {
	case <-c.ctx.Done():
	case <-time.After(nytetest.Patience):
		c.t.Fatalf("the call wasn't canceled within %s", nytetest.Patience)
	}
}

// Ended reports whether the extension has answered the call.
func (c *Call) Ended() bool {
	select {
	case <-c.ended:
		return true
	default:
		return false
	}
}
