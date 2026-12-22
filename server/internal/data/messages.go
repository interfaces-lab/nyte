package data

import (
	"context"
	"errors"
	"io"
	"sync"

	"github.com/coder/websocket"

	"github.com/interfaces-lab/nyte/server/internal/keepalive"
)

type MessageHandler func(ctx context.Context, hello []byte, conn *Messages)

type Messages struct {
	ws     *websocket.Conn
	ctx    context.Context
	cancel context.CancelFunc

	mu        sync.Mutex
	err       error
	resetting sync.WaitGroup
}

func newMessages(ws *websocket.Conn, limit int64) *Messages {
	ws.SetReadLimit(limit)
	m := &Messages{ws: ws}
	m.ctx, m.cancel = context.WithCancel(context.Background())
	return m
}

func (m *Messages) Context() context.Context {
	return m.ctx
}

func (m *Messages) Send(frame []byte) error {
	// WARNING: a canceled context drops the connection, and with it the reason a reset is sending.
	if err := keepalive.Write(context.Background(), m.ws, websocket.MessageBinary, frame); err != nil {
		m.lost(err)
		return m.failure()
	}
	return nil
}

func (m *Messages) Read() ([]byte, error) {
	kind, frame, err := m.ws.Read(context.Background())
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

func (m *Messages) Reset(reason string) {
	m.mu.Lock()
	if m.err != nil {
		m.mu.Unlock()
		return
	}
	m.err = &ResetError{Reason: reason}
	m.resetting.Add(1)
	m.mu.Unlock()
	defer m.resetting.Done()

	m.cancel()
	closeReset(m.ws, reason)
}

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
	m.resetting.Wait()
	m.cancel()
	if errors.Is(err, io.EOF) {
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

	switch {
	case m.err != nil:
	case websocket.CloseStatus(err) == websocket.StatusNormalClosure:
		m.err = io.EOF
	default:
		m.err = resetBy(err)
	}
	m.cancel()
}
