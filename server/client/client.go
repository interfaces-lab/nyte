// Package client is a Go client of the Nyte server's control socket. The CLI
// and the server's tests talk to the server through it.
package client

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"sync"
	"time"

	"github.com/coder/websocket"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/connections"
)

// ErrClosed reports that the connection to the Nyte server closed.
var ErrClosed = errors.New("the connection to the Nyte server closed")

// Answer handles a call the server makes to a service the connection serves.
// It sends the call's events with emit and returns its result.
type Answer func(ctx context.Context, method string, params jsontext.Value, emit func(event any) error) (result any, err error)

// Client is one connection to a Nyte server. It carries any number of calls
// at once and is safe for concurrent use.
type Client struct {
	conn   *websocket.Conn
	done   chan struct{}
	answer Answer

	mu        sync.Mutex
	next      uint64
	pending   map[uint64]*call
	answering map[string]context.CancelFunc
	err       error
}

// call holds the frames that arrived for one call and haven't been read.
type call struct {
	mu      sync.Mutex
	frames  []connections.BinaryFrame
	arrived chan struct{}
}

// Dial connects to the Nyte server listening at socket. The caller closes
// the Client with [Client.Close].
func Dial(ctx context.Context, socket string) (*Client, error) {
	return DialServing(ctx, socket, nil)
}

// DialServing connects to socket as [Dial] does and serves the named
// services. answer handles each call the server makes to them.
func DialServing(ctx context.Context, socket string, answer Answer, services ...string) (*Client, error) {
	conn, err := connections.Dial(ctx, socket, services...)
	if err != nil {
		return nil, err
	}
	c := &Client{
		conn:      conn,
		done:      make(chan struct{}),
		answer:    answer,
		pending:   map[uint64]*call{},
		answering: map[string]context.CancelFunc{},
	}
	go c.read() //nolint:gosec // The reader lives as long as the connection, not as long as Dial's ctx.
	return c, nil
}

// Close closes the connection and waits for its reader to stop.
func (c *Client) Close() error {
	select {
	case <-c.done:
		return nil
	default:
	}
	err := c.conn.Close(websocket.StatusNormalClosure, "")
	<-c.done
	return err
}

// Call calls method with params and decodes its result into result.
func (c *Client) Call(ctx context.Context, method string, params, result any) error {
	return c.Stream(ctx, method, params, nil, result)
}

// errRead ends a call once First has its event.
var errRead = errors.New("read the first event")

// First calls method, a stream, decodes its first event into event, and
// cancels the call. It reads a watch once, as a list. It returns an error
// when the call answers before it sends an event.
func (c *Client) First(ctx context.Context, method string, params, event any) error {
	err := c.Stream(ctx, method, params, func(first jsontext.Value) error {
		if err := json.Unmarshal(first, event); err != nil {
			return fmt.Errorf("%s: decode event: %w", method, err)
		}
		return errRead
	}, nil)
	switch {
	case errors.Is(err, errRead):
		return nil
	case err == nil:
		return fmt.Errorf("%s answered before its first event", method)
	}
	return err
}

// Stream calls method with params, passes each event it sends to onEvent, and
// decodes its result into result. A nil onEvent skips the events, and a nil
// result skips the result. When onEvent returns an error, Stream cancels the
// call and returns that error. Canceling ctx cancels the call and returns
// ctx's error. A refused call returns an
// [*api.Error], and a connection that closes first returns an error that
// wraps [ErrClosed].
func (c *Client) Stream(ctx context.Context, method string, params any, onEvent func(jsontext.Value) error, result any) error {
	encoded, err := json.Marshal(params)
	if err != nil {
		return fmt.Errorf("%s: encode params: %w", method, err)
	}

	c.mu.Lock()
	if c.err != nil {
		defer c.mu.Unlock()
		return c.err
	}
	c.next++
	id := c.next
	waiting := &call{arrived: make(chan struct{}, 1)}
	c.pending[id] = waiting
	c.mu.Unlock()
	defer func() {
		c.mu.Lock()
		delete(c.pending, id)
		c.mu.Unlock()
	}()

	// The write outlives ctx: websocket closes the whole connection when a
	// write's context ends partway.
	if err := c.conn.Write(context.Background(), websocket.MessageBinary, connections.EncodeBinaryRequest(id, method, encoded)); err != nil {
		return c.lost(ctx, method, err)
	}

	// last is the call's latest event, which a TagPatch frame patches.
	var last jsontext.Value
	for {
		waiting.mu.Lock()
		frames := waiting.frames
		waiting.frames = nil
		waiting.mu.Unlock()

		for _, reply := range frames {
			switch {
			case (reply.Tag == connections.TagEvent || reply.Tag == connections.TagPatch) && onEvent == nil:
			case reply.Tag == connections.TagEvent || reply.Tag == connections.TagPatch:
				event := reply.Payload
				if reply.Tag == connections.TagPatch {
					if event, err = api.ApplyPatch(last, event); err != nil {
						c.cancel(id)
						return fmt.Errorf("%s: %w", method, err)
					}
				}
				last = event
				if err := onEvent(event); err != nil {
					c.cancel(id)
					return err
				}
			case reply.Error != nil:
				return reply.Error
			case result == nil:
				return nil
			default:
				if err := json.Unmarshal(reply.Payload, result); err != nil {
					return fmt.Errorf("%s: decode result: %w", method, err)
				}
				return nil
			}
		}

		select {
		case <-waiting.arrived:
		case <-ctx.Done():
			c.cancel(id)
			return ctx.Err()
		case <-c.done:
			// The reader may have queued frames just before it stopped.
			waiting.mu.Lock()
			left := len(waiting.frames)
			waiting.mu.Unlock()
			if left == 0 {
				return c.lost(ctx, method, c.closed())
			}
		}
	}
}

// closed is why the connection closed, or nil while it is open.
func (c *Client) closed() error {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.err
}

func (c *Client) cancel(id uint64) {
	ctx, stop := context.WithTimeout(context.Background(), 5*time.Second)
	defer stop()
	_ = c.conn.Write(ctx, websocket.MessageBinary, connections.EncodeBinaryCancel(id))
}

func (c *Client) lost(ctx context.Context, method string, err error) error {
	if ctx.Err() != nil {
		return ctx.Err()
	}
	if closed := c.closed(); closed != nil {
		err = closed
	}
	return fmt.Errorf("%s: %w", method, err)
}

func (c *Client) read() {
	var err error
	defer func() {
		c.mu.Lock()
		c.err = fmt.Errorf("%w: %w", ErrClosed, err)
		for _, cancel := range c.answering {
			cancel()
		}
		c.mu.Unlock()
		close(c.done)
		_ = c.conn.CloseNow()
	}()

	for {
		var (
			kind websocket.MessageType
			data []byte
		)
		if kind, data, err = c.conn.Read(context.Background()); err != nil {
			return
		}

		if kind == websocket.MessageText {
			var frame api.WireFrame
			if err = json.Unmarshal(data, &frame); err != nil {
				err = fmt.Errorf("malformed text frame: %w", err)
				return
			}
			c.mu.Lock()
			switch frame.Type {
			case api.FrameCancel:
				if cancel := c.answering[frame.ID]; cancel != nil {
					cancel()
				}
			case api.FrameRequest:
				if c.answer != nil {
					ctx, cancel := context.WithCancel(context.Background())
					c.answering[frame.ID] = cancel
					go c.answerCall(ctx, cancel, frame)
				}
			}
			c.mu.Unlock()
			continue
		}

		var frame connections.BinaryFrame
		if frame, err = connections.DecodeBinaryFrame(data); err != nil {
			err = fmt.Errorf("malformed binary frame: %w", err)
			return
		}
		c.mu.Lock()
		waiting := c.pending[frame.ID]
		c.mu.Unlock()
		if waiting == nil {
			continue
		}
		waiting.mu.Lock()
		waiting.frames = append(waiting.frames, frame)
		waiting.mu.Unlock()
		select {
		case waiting.arrived <- struct{}{}:
		default:
		}
	}
}

func (c *Client) answerCall(ctx context.Context, cancel context.CancelFunc, frame api.WireFrame) {
	defer func() {
		cancel()
		c.mu.Lock()
		delete(c.answering, frame.ID)
		c.mu.Unlock()
	}()

	send := func(reply any) error {
		encoded, err := json.Marshal(reply)
		if err != nil {
			return err
		}
		return c.conn.Write(context.Background(), websocket.MessageText, encoded)
	}

	result, err := c.answer(ctx, frame.Method, frame.Params, func(event any) error {
		encoded, err := json.Marshal(event)
		if err != nil {
			return err
		}
		return send(api.EventFrame{ID: frame.ID, Event: api.JSONObject(encoded)})
	})

	reply := api.ResponseFrame{ID: frame.ID}
	switch refused, ok := errors.AsType[*api.Error](err); {
	case ok:
		reply.Error = refused
	case err != nil:
		reply.Error = &api.Error{Code: api.CodeInternal, Message: err.Error()}
	default:
		encoded, err := json.Marshal(result)
		reply.Result = api.JSONObject(encoded)
		if err != nil {
			reply.Error = &api.Error{Code: api.CodeInternal, Message: err.Error()}
		}
	}
	_ = send(reply)
}
