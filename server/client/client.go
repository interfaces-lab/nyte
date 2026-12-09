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

	"github.com/interfaces-lab/nyte/server/connections"
)

var ErrClosed = errors.New("the connection to the Nyte server closed")

type Client struct {
	conn *websocket.Conn
	done chan struct{}

	writeMu sync.Mutex
	slots   map[string]uint64

	mu      sync.Mutex
	next    uint64
	pending map[uint64]*call
	err     error
}

type call struct {
	mu      sync.Mutex
	queue   []connections.BinaryFrame
	arrived chan struct{}
}

func Dial(ctx context.Context, socket string) (*Client, error) {
	conn, err := connections.Dial(ctx, socket)
	if err != nil {
		return nil, err
	}

	c := &Client{
		conn:    conn,
		done:    make(chan struct{}),
		slots:   map[string]uint64{},
		pending: map[uint64]*call{},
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

func (c *Client) Stream(ctx context.Context, method string, params any, onEvent func(jsontext.Value) error, result any) error {
	var encoded jsontext.Value

	if raw, ok := params.(jsontext.Value); ok {
		encoded = raw
	} else if params != nil {
		var err error

		encoded, err = json.Marshal(params)
		if err != nil {
			return fmt.Errorf("%s: encode the params: %w", method, err)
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
	if !known {
		slot = uint64(len(c.slots) + 1)
	}

	frame := connections.EncodeBinaryRequest(id, slot, method, encoded, !known)
	writeErr := c.conn.Write(ctx, websocket.MessageBinary, frame)
	if writeErr == nil && !known {
		c.slots[method] = slot
	}
	c.writeMu.Unlock()

	if writeErr != nil {
		return c.lost(ctx, method, writeErr)
	}

	for {
		var (
			reply connections.BinaryFrame
			err   error
		)

		for {
			waiting.mu.Lock()

			if len(waiting.queue) > 0 {
				reply = waiting.queue[0]
				waiting.queue[0] = connections.BinaryFrame{}
				waiting.queue = waiting.queue[1:]
				if len(waiting.queue) == 0 {
					waiting.queue = waiting.queue[:0]
				}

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

		if rawOut, ok := result.(*jsontext.Value); ok {
			*rawOut = reply.Payload.Clone()

			return nil
		}

		if err := json.Unmarshal(reply.Payload, result); err != nil {
			return fmt.Errorf("%s: read the result: %w", method, err)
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
		c.mu.Unlock()

		close(c.done)
		_ = c.conn.CloseNow()
	}()

	for {
		var data []byte

		if _, data, err = c.conn.Read(context.Background()); err != nil {
			return
		}

		frame, decErr := connections.DecodeBinaryFrame(data)
		if decErr != nil {
			err = fmt.Errorf("the server sent a malformed binary frame: %w", decErr)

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
