package plugin

import (
	"bufio"
	"context"
	"encoding/binary"
	"encoding/json"
	"encoding/json/jsontext"
	jsonv2 "encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"runtime/debug"
	"strconv"
	"sync"

	"github.com/interfaces-lab/nyte/server/proto"
)

var ErrConnClosed = errors.New("ipc connection closed")

const MaxPeerRequests = 256

var errBusy = proto.NewError(proto.ErrInternal, "the server is answering too many requests")

type Handler interface {
	Notify(Message)
	Request(ctx context.Context, m Message) (any, error)
}

type NotifyOnly func(Message)

func (f NotifyOnly) Notify(m Message) { f(m) }

func (NotifyOnly) Request(_ context.Context, m Message) (any, error) {
	return nil, proto.NewError(proto.ErrUnknownMethod, "no request is named "+m.Method)
}

type Conn struct {
	writeMu sync.Mutex
	out     *bufio.Writer

	slots chan struct{}

	mu      sync.Mutex
	next    uint64
	pending map[uint64]chan Message
	err     error
	done    chan struct{}
}

func NewConn(w io.Writer) *Conn {
	return &Conn{
		out: bufio.NewWriter(w), slots: make(chan struct{}, MaxPeerRequests),
		pending: map[uint64]chan Message{}, done: make(chan struct{}),
	}
}

type messageKind int

const (
	kindInvalid messageKind = iota
	kindRequest
	kindReply
	kindNotification
)

func classify(m Message) messageKind {
	switch {
	case m.ID != 0 && m.Method != "":
		return kindRequest
	case m.ID != 0:
		return kindReply
	case m.Method != "":
		return kindNotification
	}
	return kindInvalid
}

func (c *Conn) Serve(r io.Reader, h Handler) error {
	br, ok := r.(*bufio.Reader)
	if !ok {
		br = bufio.NewReaderSize(r, 64<<10)
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	var err error
	for {
		var m Message
		m, err = readFrame(br)
		if err != nil {
			break
		}
		switch classify(m) {
		case kindNotification:
			h.Notify(m)
		case kindReply:
			c.mu.Lock()
			reply, ok := c.pending[m.ID]
			if ok {
				delete(c.pending, m.ID)
			}
			c.mu.Unlock()
			if ok {
				reply <- m
			}
		case kindRequest:
			select {
			case c.slots <- struct{}{}:
				go c.answer(ctx, h, m)
			default:
				go func() { _ = c.reply(m.ID, m.Method, nil, errBusy) }()
			}
		case kindInvalid:
		}
	}
	c.mu.Lock()
	c.err = fmt.Errorf("%w: %w", ErrConnClosed, err)
	c.mu.Unlock()
	close(c.done)
	return err
}

func (c *Conn) answer(ctx context.Context, h Handler, m Message) {
	defer func() { <-c.slots }()
	result, err := handle(ctx, h, m)
	if err != nil {
		failure, ok := errors.AsType[*proto.Error](err)
		if !ok {
			failure = proto.NewError(proto.ErrInternal, err.Error())
		}
		_ = c.reply(m.ID, m.Method, nil, failure)
		return
	}
	_ = c.reply(m.ID, m.Method, result, nil)
}

func handle(ctx context.Context, h Handler, m Message) (result any, err error) {
	defer func() {
		if p := recover(); p != nil {
			slog.Error("ipc request handler panicked", "method", m.Method, "panic", p, "stack", string(debug.Stack()))
			result, err = nil, proto.NewError(proto.ErrInternal, "the server failed to answer "+m.Method)
		}
	}()
	return h.Request(ctx, m)
}

func (c *Conn) Done() <-chan struct{} { return c.done }

func (c *Conn) Call(ctx context.Context, method string, params, result any) error {
	wait, err := c.Start(method, params)
	if err != nil {
		return err
	}
	return wait(ctx, result)
}

// Start sends a request and returns the wait for its reply. Requests started one after another
// reach the peer in that order, however their replies interleave.
func (c *Conn) Start(method string, params any) (func(ctx context.Context, result any) error, error) {
	reply := make(chan Message, 1)
	c.mu.Lock()
	if c.err != nil {
		err := c.err
		c.mu.Unlock()
		return nil, err
	}
	c.next++
	id := c.next
	c.pending[id] = reply
	c.mu.Unlock()

	if err := c.send(id, method, params); err != nil {
		c.cancelPending(id)
		return nil, err
	}
	return func(ctx context.Context, result any) error {
		select {
		case m := <-reply:
			return decodeReply(method, m, result)
		case <-c.done:
			select {
			case m := <-reply:
				return decodeReply(method, m, result)
			default:
			}
			c.cancelPending(id)
			c.mu.Lock()
			defer c.mu.Unlock()
			return c.err
		case <-ctx.Done():
			c.cancelPending(id)
			return fmt.Errorf("call %s: %w", method, ctx.Err())
		}
	}, nil
}

func decodeReply(method string, m Message, result any) error {
	if m.Error != nil {
		return m.Error
	}
	if result == nil || len(m.Result) == 0 {
		return nil
	}
	if raw, ok := result.(*json.RawMessage); ok {
		*raw = m.Result
		return nil
	}
	if err := jsonv2.Unmarshal(m.Result, result, ipcDecodeOpts); err != nil {
		return fmt.Errorf("decode %s result: %w", method, err)
	}
	return nil
}

func (c *Conn) cancelPending(id uint64) {
	c.mu.Lock()
	delete(c.pending, id)
	c.mu.Unlock()
}

func (c *Conn) Notify(method string, params any) error {
	return c.send(0, method, params)
}

func (c *Conn) send(id uint64, method string, params any) error {
	var encoded []byte
	if params != nil {
		var err error
		encoded, err = encodeJSON(params)
		if err != nil {
			return fmt.Errorf("encode %s params: %w", method, err)
		}
	}
	c.writeMu.Lock()
	defer c.writeMu.Unlock()
	frame := append(c.out.AvailableBuffer(), 0, 0, 0, 0, '{')
	comma := false
	if id != 0 {
		frame = append(frame, `"id":`...)
		frame = strconv.AppendUint(frame, id, 10)
		comma = true
	}
	if method != "" {
		if comma {
			frame = append(frame, ',')
		}
		frame = append(frame, `"method":`...)
		var err error
		frame, err = jsontext.AppendQuote(frame, method)
		if err != nil {
			return fmt.Errorf("encode %s method: %w", method, err)
		}
		comma = true
	}
	if params != nil {
		if comma {
			frame = append(frame, ',')
		}
		frame = append(frame, `"params":`...)
		frame = append(frame, encoded...)
	}
	frame = append(frame, '}')
	return c.write(method, frame)
}

func (c *Conn) reply(id uint64, method string, result any, failure *proto.Error) error {
	var field string
	var encoded []byte
	var err error
	if failure == nil {
		field = `,"result":`
		if encoded, err = encodeJSON(result); err != nil {
			return c.reply(id, method, nil, proto.NewError(proto.ErrInternal, "encode "+method+" result: "+err.Error()))
		}
	} else {
		field = `,"error":`
		if encoded, err = appendProtoError(nil, failure); err != nil {
			return c.reply(id, method, nil, proto.NewError(proto.ErrInternal, "encode "+method+" error"))
		}
	}
	c.writeMu.Lock()
	frame := append(c.out.AvailableBuffer(), 0, 0, 0, 0)
	frame = append(frame, `{"id":`...)
	frame = strconv.AppendUint(frame, id, 10)
	frame = append(frame, field...)
	frame = append(frame, encoded...)
	frame = append(frame, '}')
	if failure == nil && len(frame[4:]) > MaxFrame {
		c.writeMu.Unlock()
		return c.reply(id, method, nil, proto.NewError(proto.ErrInternal, method+" result exceeds the frame limit"))
	}
	err = c.write(method, frame)
	c.writeMu.Unlock()
	return err
}

var jsonNull = json.RawMessage("null")

func encodeJSON(v any) (json.RawMessage, error) {
	raw, ok := v.(json.RawMessage)
	switch {
	case v == nil, ok && len(raw) == 0:
		return jsonNull, nil
	case !ok:
		return jsonv2.Marshal(v, v1CompatMarshalOpts)
	case !raw.IsValid(jsontext.AllowDuplicateNames(true)):
		return nil, errors.New("invalid json")
	}
	return raw, nil
}

func (c *Conn) write(method string, frame []byte) error {
	bodyLen := len(frame[4:])
	if bodyLen > MaxFrame {
		return fmt.Errorf("send %s: frame of %d bytes exceeds %d", method, bodyLen, MaxFrame)
	}
	binary.LittleEndian.PutUint32(frame[:4], uint32(bodyLen))
	_, _ = c.out.Write(frame)
	if err := c.out.Flush(); err != nil {
		return fmt.Errorf("send %s: %w", method, err)
	}
	return nil
}
