package nytetest

import (
	"context"
	"encoding/json/jsontext"
	"errors"
	"sync"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/client"
)

// Client is one connection to the server, on the owner's socket or the
// engine's.
type Client struct {
	app    *App
	socket string

	mu   sync.Mutex
	conn *client.Client
}

func (c *Client) connect(answer client.Answer, services ...string) {
	c.app.t.Helper()

	conn := c.app.dial(c.socket, answer, services...)

	c.mu.Lock()
	c.conn = conn
	c.mu.Unlock()
}

func (c *Client) current() *client.Client {
	c.mu.Lock()
	defer c.mu.Unlock()

	return c.conn
}

// Dial opens another connection on c's socket, as a second window or a second
// engine would.
func (c *Client) Dial() *Client {
	c.app.t.Helper()

	return c.Serve(nil)
}

// Serve opens another connection on c's socket that serves services, whose
// callbacks answer handles, as a client offering the browser does.
func (c *Client) Serve(answer client.Answer, services ...string) *Client {
	c.app.t.Helper()

	served := &Client{app: c.app, socket: c.socket}
	served.connect(answer, services...)

	return served
}

// Close hangs up, as a client whose process exits does.
func (c *Client) Close() {
	c.app.t.Helper()
	if err := c.current().Close(); err != nil {
		c.app.t.Errorf("close connection: %v", err)
	}
}

// Socket is the path of the Unix socket c is connected on.
func (c *Client) Socket() string { return c.socket }

// Call makes a call and waits for its answer.
func (c *Client) Call(method string, params any) *Result {
	c.app.t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), Patience)
	defer cancel()

	var answer jsontext.Value

	err := c.current().Call(ctx, method, params, &answer)

	return c.answered(method, answer, err)
}

// First reads the first event of a call that streams as its answer, as a
// client reads a watch once, and cancels the call.
func (c *Client) First(method string, params any) *Result {
	c.app.t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), Patience)
	defer cancel()

	var event jsontext.Value

	err := c.current().First(ctx, method, params, &event)

	return c.answered(method, event, err)
}

func (c *Client) answered(method string, answer jsontext.Value, err error) *Result {
	r := &Result{t: c.app.t, method: method, raw: answer}

	if refused, ok := errors.AsType[*api.Error](err); ok {
		r.refused = refused
	} else if errors.Is(err, context.Canceled) {
		r.refused = &api.Error{Code: api.CodeCanceled, Message: err.Error()}
	} else if err != nil {
		r.transport = err
	}

	return r
}

// Watch makes a call that streams, such as turns.watch or runs.claim, and
// follows its events until it answers or the test ends. A call that only
// answers can be watched too, to wait for its answer while the test goes on.
func (c *Client) Watch(method string, params any) *Stream {
	c.app.t.Helper()

	ctx, cancel := context.WithCancel(context.Background())
	s := &Stream{t: c.app.t, method: method, cancel: cancel, arrived: make(chan struct{}, 1), done: make(chan struct{})}

	conn := c.current()

	go func() {
		var answer jsontext.Value

		err := conn.Stream(ctx, method, params, func(event jsontext.Value) error {
			s.mu.Lock()
			s.events = append(s.events, event.Clone())
			s.mu.Unlock()

			select {
			case s.arrived <- struct{}{}:
			default:
			}

			return nil
		}, &answer)

		s.answer = c.answered(method, answer, err)
		close(s.done)
	}()

	c.app.t.Cleanup(func() {
		cancel()
		<-s.done
	})

	return s
}
