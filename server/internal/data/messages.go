package data

import (
	"context"
	"errors"
	"io"
	"sync"

	"github.com/coder/websocket"

	"github.com/interfaces-lab/nyte/server/internal/keepalive"
)

// MessageHandler serves the [Messages] stream a ticket opened. hello is what
// the client's HELLO carried after the ticket. ctx ends when the stream
// closes or resets. The stream closes when the handler returns.
type MessageHandler func(ctx context.Context, hello []byte, conn *Messages)

// Messages is a stream of whole binary messages, each starting with its type,
// for a subprotocol such as [Terminal] that defines its own frames and its own
// flow control. Send is safe to call from several goroutines. Read is for one
// goroutine at a time.
type Messages struct {
	ws     *websocket.Conn
	ctx    context.Context
	cancel context.CancelFunc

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

// Send writes frame as one binary message. It returns io.EOF once the stream
// has closed normally, and a [ResetError] once it was reset.
func (m *Messages) Send(frame []byte) error {
	if err := keepalive.Write(m.ctx, m.ws, websocket.MessageBinary, frame); err != nil {
		m.lost(err)
		return m.failure()
	}
	return nil
}

// Read waits for the next binary message from the other side. It returns
// io.EOF once the other side has closed the stream normally, and a
// [ResetError] once the stream was reset. A message that isn't binary, or is
// empty, resets the stream.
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

// Reset ends the stream at once, closing the WebSocket with [CloseReset] and
// reason. Resetting a stream that has already ended does nothing.
func (m *Messages) Reset(reason string) {
	m.mu.Lock()
	if m.err != nil {
		m.mu.Unlock()
		return
	}
	m.err = &ResetError{Reason: reason}
	m.mu.Unlock()

	m.cancel()
	closeReset(m.ws, reason)
}

// Close ends the stream normally, after every message sent so far. It returns
// the [ResetError] of a stream that was reset, and nil otherwise.
func (m *Messages) Close() error {
	m.mu.Lock()
	err := m.err
	if err == nil {
		m.err = io.EOF
	}
	m.mu.Unlock()

	if err == nil {
		_ = m.ws.Close(websocket.StatusNormalClosure, "")
	}
	m.cancel()
	if errors.Is(err, io.EOF) {
		return nil
	}
	return err
}

// failure returns why the stream ended: io.EOF or a ResetError.
func (m *Messages) failure() error {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.err
}

// lost records that the WebSocket failed with err, unless the stream had
// already ended, and cancels the stream's context.
func (m *Messages) lost(err error) {
	m.mu.Lock()
	defer m.mu.Unlock()

	switch {
	case m.err != nil:
	case websocket.CloseStatus(err) == websocket.StatusNormalClosure:
		m.err = io.EOF
	default:
		m.err = resetBy(err)
	}
	m.cancel()
}
