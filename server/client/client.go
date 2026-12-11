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

// maxMethodSlots is how many method names the server lets one connection assign slots to.
const maxMethodSlots = 256

// ErrClosed reports that the connection to the Nyte server closed.
var ErrClosed = errors.New("the connection to the Nyte server closed")

// Answer handles a server-initiated callback on a serving connection.
type Answer func(ctx context.Context, method string, params jsontext.Value, emit func(event any) error) (result any, err error)

// Client is a multiplexed RPC connection to a Nyte server.
type Client struct {
	conn   *websocket.Conn
	done   chan struct{}
	answer Answer

	writeMu sync.Mutex
	slots   map[string]uint64

	mu        sync.Mutex
	next      uint64
	pending   map[uint64]*call
	answering map[string]context.CancelFunc
	err       error
}

type call struct {
	mu      sync.Mutex
	queue   []connections.BinaryFrame
	arrived chan struct{}
}

// Dial connects to the Nyte server listening at socket.
func Dial(ctx context.Context, socket string) (*Client, error) {
	return DialServing(ctx, socket, nil)
}

// DialServing connects to socket and advertises services whose callbacks are handled by answer.
func DialServing(ctx context.Context, socket string, answer Answer, services ...string) (*Client, error) {
	conn, err := connections.Dial(ctx, socket, services...)
	if err != nil {
		return nil, err
	}
	c := &Client{
		conn:    conn,
		done:    make(chan struct{}),
		answer:  answer,
		slots:   map[string]uint64{},
		pending: map[uint64]*call{},
	}
	if answer != nil {
		c.answering = map[string]context.CancelFunc{}
	}
	go c.read() //nolint:gosec // The reader lives as long as the connection, not as long as Dial's ctx.
	return c, nil
}

// Close closes the connection and waits for the reader loop to exit.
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

// Call invokes method with params and decodes the response into result.
func (c *Client) Call(ctx context.Context, method string, params, result any) error {
	return c.Stream(ctx, method, params, nil, result)
}

// Stream invokes method, delivering each event to onEvent until the final result arrives.
func (c *Client) Stream(ctx context.Context, method string, params any, onEvent func(jsontext.Value) error, result any) error {
	var encoded jsontext.Value
	if raw, ok := params.(jsontext.Value); ok {
		encoded = raw
	} else if params != nil {
		var err error
		if encoded, err = json.Marshal(params); err != nil {
			return fmt.Errorf("%s: encode params: %w", method, err)
		}
	}

	c.mu.Lock()
	if c.err != nil {
		err := c.err
		c.mu.Unlock()
		return err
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

	c.writeMu.Lock()
	slot, known := c.slots[method]
	define := !known && len(c.slots) < maxMethodSlots
	if define {
		slot = uint64(len(c.slots) + 1)
	}
	writeErr := c.conn.Write(ctx, websocket.MessageBinary, connections.EncodeBinaryRequest(id, slot, method, encoded, define))
	if writeErr == nil && define {
		c.slots[method] = slot
	}
	c.writeMu.Unlock()
	if writeErr != nil {
		return c.lost(ctx, method, writeErr)
	}

	for {
		var reply connections.BinaryFrame
		var err error
		for {
			waiting.mu.Lock()
			if len(waiting.queue) > 0 {
				reply = waiting.queue[0]
				waiting.queue[0] = connections.BinaryFrame{}
				waiting.queue = waiting.queue[1:]
				waiting.mu.Unlock()
				break
			}
			waiting.mu.Unlock()

			select {
			case <-waiting.arrived:
			case <-c.done:
				waiting.mu.Lock()
				empty := len(waiting.queue) == 0
				waiting.mu.Unlock()
				if empty {
					err = c.closedErr()
				}
			case <-ctx.Done():
				err = ctx.Err()
			}
			if err != nil {
				break
			}
		}
		if err != nil {
			c.cancel(id)
			return c.lost(ctx, method, err)
		}

		if reply.Tag == connections.TagEvent {
			if onEvent == nil {
				continue
			}
			if err := onEvent(reply.Payload); err != nil {
				c.cancel(id)
				return err
			}
			continue
		}

		if reply.Error != nil {
			return reply.Error
		}
		if result == nil {
			return nil
		}
		if raw, ok := result.(*jsontext.Value); ok {
			*raw = reply.Payload
			return nil
		}
		if err := json.Unmarshal(reply.Payload, result); err != nil {
			return fmt.Errorf("%s: decode result: %w", method, err)
		}
		return nil
	}
}

func (c *Client) closedErr() error {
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
	if closed := c.closedErr(); closed != nil {
		return fmt.Errorf("%s: %w", method, closed)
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
		kind, data, readErr := c.conn.Read(context.Background())
		if readErr != nil {
			err = readErr
			return
		}

		if kind == websocket.MessageText {
			var frame connections.Request
			if err = json.Unmarshal(data, &frame); err != nil {
				err = fmt.Errorf("malformed text frame: %w", err)
				return
			}
			c.mu.Lock()
			if frame.Type == connections.FrameCancel {
				if cancel := c.answering[frame.ID]; cancel != nil {
					cancel()
				}
			} else if c.answer != nil {
				ctx, cancel := context.WithCancel(context.Background())
				c.answering[frame.ID] = cancel
				go c.answerCall(ctx, cancel, frame)
			}
			c.mu.Unlock()
			continue
		}

		frame, decErr := connections.DecodeBinaryFrame(data)
		if decErr != nil {
			err = fmt.Errorf("malformed binary frame: %w", decErr)
			return
		}
		c.mu.Lock()
		waiting := c.pending[frame.ID]
		c.mu.Unlock()
		if waiting == nil {
			continue
		}
		waiting.mu.Lock()
		waiting.queue = append(waiting.queue, frame)
		waiting.mu.Unlock()
		select {
		case waiting.arrived <- struct{}{}:
		default:
		}
	}
}

func (c *Client) answerCall(ctx context.Context, cancel context.CancelFunc, frame connections.Request) {
	defer func() {
		cancel()
		c.mu.Lock()
		delete(c.answering, frame.ID)
		c.mu.Unlock()
	}()

	send := func(reply connections.Frame) error {
		encoded, err := json.Marshal(reply)
		if err != nil {
			return err
		}
		return c.conn.Write(context.Background(), websocket.MessageText, encoded)
	}

	result, err := c.answer(ctx, frame.Method, frame.Params, func(event any) error {
		encoded, encodeErr := json.Marshal(event)
		if encodeErr != nil {
			return encodeErr
		}
		return send(connections.Frame{Type: connections.FrameEvent, ID: frame.ID, Event: encoded})
	})

	reply := connections.Frame{Type: connections.FrameResponse, ID: frame.ID}
	switch refused, ok := errors.AsType[*api.Error](err); {
	case ok:
		reply.Error = refused
	case err != nil:
		reply.Error = &api.Error{Code: api.CodeInternal, Message: err.Error()}
	default:
		if reply.Result, err = json.Marshal(result); err != nil {
			reply.Error = &api.Error{Code: api.CodeInternal, Message: err.Error()}
		}
	}
	_ = send(reply)
}
