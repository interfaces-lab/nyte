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

type Extension struct {
	t            testing.TB
	conn         *nytetest.Client
	registration *nytetest.Stream

	mu      sync.Mutex
	answers map[string]func(*Call) any
	calls   map[string][]*Call
	arrived chan struct{}
}

func Register(app *nytetest.App, manifest nytetest.Params) *Extension {
	app.T().Helper()

	e := &Extension{t: app.T(), answers: map[string]func(*Call) any{}, calls: map[string][]*Call{}, arrived: make(chan struct{})}
	e.conn = app.Engine().Serve(e.answer, "extension")
	e.registration = e.conn.Watch("extensions.register", manifest)
	e.registration.Next()

	return e
}

func (e *Extension) Respond(name string, answer func(*Call) any) *Extension {
	e.mu.Lock()
	e.answers[name] = answer
	e.mu.Unlock()

	return e
}

func (e *Extension) Hang(name string) *Extension {
	return e.Respond(name, func(c *Call) any {
		<-c.ctx.Done()

		return c.ctx.Err()
	})
}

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

func (e *Extension) Settings() *nytetest.JSON {
	e.t.Helper()

	return e.registration.Next()
}

func (e *Extension) Cancel() *nytetest.Result {
	e.t.Helper()
	e.registration.Cancel()

	return e.registration.End()
}

func (e *Extension) End() *nytetest.Result {
	e.t.Helper()

	return e.registration.End()
}

func (e *Extension) Client() *nytetest.Client { return e.conn }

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

type Call struct {
	*nytetest.JSON

	t        testing.TB
	ctx      context.Context
	emit     func(any) error
	answered chan any
	ended    chan struct{}

	settled atomic.Bool
}

func (c *Call) Emit(output string) error {
	return c.emit(nytetest.Params{"output": output})
}

func (c *Call) Answer(result any) {
	c.t.Helper()

	if c.settled.Swap(true) {
		c.t.Fatalf("the call was answered already")
	}

	c.answered <- result
}

func (c *Call) AwaitCancel() {
	c.t.Helper()

	select {
	case <-c.ctx.Done():
	case <-time.After(nytetest.Patience):
		c.t.Fatalf("the call wasn't canceled within %s", nytetest.Patience)
	}
}

func (c *Call) Ended() bool {
	select {
	case <-c.ended:
		return true
	default:
		return false
	}
}
