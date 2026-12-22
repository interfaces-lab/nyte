package nytetest

import (
	"context"
	"encoding/json/jsontext"
	"errors"
	"sync"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/client"
)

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

func (c *Client) Dial() *Client {
	c.app.t.Helper()

	return c.Serve(nil)
}

func (c *Client) Serve(answer client.Answer, services ...string) *Client {
	c.app.t.Helper()

	served := &Client{app: c.app, socket: c.socket}
	served.connect(answer, services...)

	return served
}

func (c *Client) Close() {
	c.app.t.Helper()
	if err := c.current().Close(); err != nil {
		c.app.t.Errorf("close connection: %v", err)
	}
}

func (c *Client) Socket() string { return c.socket }

func (c *Client) Call(method string, params any) *Result {
	c.app.t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), Patience)
	defer cancel()

	var answer jsontext.Value

	err := c.current().Call(ctx, method, params, &answer)

	return c.answered(method, answer, err)
}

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
