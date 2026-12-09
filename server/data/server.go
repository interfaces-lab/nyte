package data

import (
	"context"
	"errors"
	"net/http"
	"sync"
	"time"

	"github.com/coder/websocket"

	"github.com/interfaces-lab/nyte/server/keepalive"
)

const handshakeTimeout = 5 * time.Second

var liveness = keepalive.Limits{Quiet: 30 * time.Second, Answer: 15 * time.Second, Stall: 10 * time.Second}

type Handler func(ctx context.Context, stream *Stream)

type Server struct {
	tickets tickets

	ctx  context.Context
	stop context.CancelFunc

	mu      sync.Mutex
	stopped bool
	streams sync.WaitGroup
}

func New(ctx context.Context, ttl time.Duration) *Server {
	s := &Server{tickets: tickets{ttl: ttl, open: map[Ticket]issued{}}}
	s.ctx, s.stop = context.WithCancel(ctx)

	return s
}

func (s *Server) Issue(owner context.Context, handle Handler) (Ticket, time.Time) {
	return s.tickets.issue(owner, handle)
}

func (s *Server) Close() {
	s.mu.Lock()
	s.stopped = true
	s.mu.Unlock()

	s.stop()
	s.streams.Wait()
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	if s.stopped {
		s.mu.Unlock()
		http.Error(w, "the Nyte server is stopping", http.StatusServiceUnavailable)

		return
	}

	s.streams.Add(1)
	s.mu.Unlock()

	defer s.streams.Done()

	ws, err := keepalive.Accept(w, r, &websocket.AcceptOptions{Subprotocols: []string{Bytes}, CompressionMode: websocket.CompressionDisabled}, liveness)
	if err != nil {
		return
	}

	if ws.Subprotocol() != Bytes {
		reject(ws, ErrRejectedSubprotocol)

		return
	}

	reading, cancel := context.WithTimeout(s.ctx, handshakeTimeout)
	kind, hello, err := ws.Read(reading)
	cancel()

	if err != nil {
		_ = ws.CloseNow()

		return
	}

	if kind != websocket.MessageBinary || len(hello) != helloLength || hello[0] != frameHello {
		reject(ws, ErrRejectedMalformed)

		return
	}

	handle, owner, ok := s.tickets.redeem(Ticket(hello[1:]))
	if !ok {
		reject(ws, ErrRejectedTicket)

		return
	}

	writing, cancel := context.WithTimeout(s.ctx, handshakeTimeout)
	err = ws.Write(writing, websocket.MessageBinary, []byte{frameWelcome})
	cancel()

	if err != nil {
		_ = ws.CloseNow()

		return
	}

	stream := newStream(s.ctx, ws)
	defer context.AfterFunc(s.ctx, func() { stream.Reset("the Nyte server is stopping") })()
	defer context.AfterFunc(owner, func() { stream.Reset("the connection that asked for the stream closed") })()

	defer context.AfterFunc(r.Context(), func() { stream.Reset(listenerClosed(r.Context())) })()

	handle(stream.Context(), stream)

	_ = stream.Close()
}

func listenerClosed(listening context.Context) string {
	if cause := context.Cause(listening); !errors.Is(cause, context.Canceled) {
		return cause.Error()
	}

	return "the server stopped listening where this stream came in"
}

func reject(ws *websocket.Conn, reason RejectError) {
	ctx, cancel := context.WithTimeout(context.Background(), handshakeTimeout)
	defer cancel()

	_ = ws.Write(ctx, websocket.MessageBinary, []byte{frameReject, byte(reason)})
	_ = ws.Close(websocket.StatusPolicyViolation, "rejected")
}
