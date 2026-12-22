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

var ErrClosed = errors.New("the connection to the Nyte server closed")

type Answer func(ctx context.Context, method string, params jsontext.Value, emit func(event any) error) (result any, err error)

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

type call struct {
	mu      sync.Mutex
	frames  []connections.BinaryFrame
	arrived chan struct{}
}

func Dial(ctx context.Context, socket string) (*Client, error) {
	return DialServing(ctx, socket, nil)
}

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

func (c *Client) Call(ctx context.Context, method string, params, result any) error {
	return c.Stream(ctx, method, params, nil, result)
}

var errRead = errors.New("read the first event")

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
			waiting.mu.Lock()
			left := len(waiting.frames)
			waiting.mu.Unlock()
			if left == 0 {
				return c.lost(ctx, method, c.closed())
			}
		}
	}
}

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
