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

// liveness is how long the other side of a stream may stay silent, or leave
// a write unread, before the stream is reset.
var liveness = keepalive.Limits{Quiet: 30 * time.Second, Answer: 15 * time.Second, Stall: 10 * time.Second}

// Handler serves one stream, from the server's side. Its context ends with
// the stream or when the server stops. The stream is closed when it returns.
type Handler func(ctx context.Context, stream *Stream)

// Server issues tickets and serves the streams they open.
type Server struct {
	tickets tickets

	ctx  context.Context
	stop context.CancelFunc

	mu      sync.Mutex
	stopped bool
	streams sync.WaitGroup
}

// New makes a server whose streams are reset when ctx ends or Close is
// called. A ticket can be redeemed for ttl after it is issued.
func New(ctx context.Context, ttl time.Duration) *Server {
	s := &Server{tickets: tickets{ttl: ttl, open: map[Ticket]issued{}}}
	s.ctx, s.stop = context.WithCancel(ctx)

	return s
}

// Issue makes a ticket for one stream, which handle serves once the ticket
// is redeemed. It returns when the ticket expires. The ticket and its
// stream belong to owner, the connection that asked for them: once it has
// ended, the ticket can't be redeemed and the stream is reset.
func (s *Server) Issue(owner context.Context, handle Handler) (Ticket, time.Time) {
	return s.tickets.issue(owner, handle)
}

// Close resets every stream and returns once their handlers have.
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
		reject(ws, RejectSubprotocol)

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
		reject(ws, RejectMalformed)

		return
	}

	handle, owner, ok := s.tickets.redeem(Ticket(hello[1:]))
	if !ok {
		reject(ws, RejectTicket)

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

	// A listener that goes away, as the tailnet does, takes its streams
	// with it.
	defer context.AfterFunc(r.Context(), func() { stream.Reset(listenerClosed(r.Context())) })()

	handle(stream.Context(), stream)

	_ = stream.Close()
}

// listenerClosed is why a listener whose context is listening stopped.
func listenerClosed(listening context.Context) string {
	if cause := context.Cause(listening); !errors.Is(cause, context.Canceled) {
		return cause.Error()
	}

	return "the server stopped listening where this stream came in"
}

func reject(ws *websocket.Conn, reason Reject) {
	ctx, cancel := context.WithTimeout(context.Background(), handshakeTimeout)
	defer cancel()

	_ = ws.Write(ctx, websocket.MessageBinary, []byte{frameReject, byte(reason)})
	_ = ws.Close(websocket.StatusPolicyViolation, "rejected")
}
