package data

import (
	"context"
	"errors"
	"io"
	"strings"
	"sync"

	"github.com/coder/websocket"

	"github.com/interfaces-lab/nyte/server/keepalive"
)

// A stream both sides closed normally reads as io.EOF.
var errClosed = io.EOF

// MessageHandler serves one redeemed stream of a message subprotocol. hello is
// what the client's HELLO carried after the ticket.
type MessageHandler func(ctx context.Context, hello []byte, conn *Messages)

// Messages is a /api/data stream whose frames are whole binary messages, each
// starting with its type, for a subprotocol such as [Terminal] that defines
// its own frames and its own flow control.
type Messages struct {
	ws     *websocket.Conn
	ctx    context.Context
	cancel context.CancelFunc

	sending sync.Mutex

	mu  sync.Mutex
	err error
}

func newMessages(ctx context.Context, ws *websocket.Conn, limit int64) *Messages {
	ws.SetReadLimit(limit)
	m := &Messages{ws: ws}
	m.ctx, m.cancel = context.WithCancel(ctx)
	return m
}

// Context returns a context that is canceled when the stream closes or resets.
func (m *Messages) Context() context.Context {
	return m.ctx
}

// Send writes frame as one binary message.
func (m *Messages) Send(frame []byte) error {
	m.sending.Lock()
	err := keepalive.Write(m.ctx, m.ws, websocket.MessageBinary, frame)
	m.sending.Unlock()
	if err != nil {
		m.lost(err)
		return m.failure()
	}
	return nil
}

// Read waits for the next binary message from the other side.
func (m *Messages) Read() ([]byte, error) {
	kind, frame, err := m.ws.Read(m.ctx)
	switch {
	case err != nil:
		m.lost(err)
		return nil, m.failure()
	case kind != websocket.MessageBinary || len(frame) == 0:
		m.Reset("a data frame is a binary message that starts with its type")
		return nil, m.failure()
	}
	return frame, nil
}

// Reset aborts the stream and closes the WebSocket with CloseReset and reason.
func (m *Messages) Reset(reason string) {
	m.mu.Lock()
	if m.err != nil {
		m.mu.Unlock()
		return
	}
	m.err = &ResetError{Reason: reason}
	m.mu.Unlock()

	m.cancel()
	_ = m.ws.Close(CloseReset, strings.ToValidUTF8(reason[:min(len(reason), maxReason)], ""))
}

// Close ends the stream normally, after every frame sent so far.
func (m *Messages) Close() error {
	m.mu.Lock()
	err := m.err
	if err == nil {
		m.err = errClosed
	}
	m.mu.Unlock()

	if err == nil {
		_ = m.ws.Close(websocket.StatusNormalClosure, "")
	}
	m.cancel()
	if errors.Is(err, errClosed) {
		return nil
	}
	return err
}

func (m *Messages) failure() error {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.err
}

func (m *Messages) lost(err error) {
	m.mu.Lock()
	defer m.mu.Unlock()

	closing, isClose := errors.AsType[websocket.CloseError](err)
	switch {
	case m.err != nil:
	case isClose && closing.Code == websocket.StatusNormalClosure:
		m.err = errClosed
	case isClose && closing.Code == CloseReset:
		m.err = &ResetError{Reason: closing.Reason}
	case isClose:
		m.err = &ResetError{Reason: "the other side closed the stream before it finished"}
	default:
		m.err = &ResetError{Reason: "lost the connection: " + err.Error()}
	}
	m.cancel()
}
