package data

import (
	"context"
	"net/http"
	"sync"
	"time"

	"github.com/coder/websocket"
)

const handshakeTimeout = 5 * time.Second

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
// is redeemed. It returns when the ticket expires.
func (s *Server) Issue(handle Handler) (Ticket, time.Time) {
	return s.tickets.issue(handle)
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

	ws, err := websocket.Accept(w, r, &websocket.AcceptOptions{Subprotocols: []string{Bytes}, CompressionMode: websocket.CompressionDisabled})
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

	handle, ok := s.tickets.redeem(Ticket(hello[1:]))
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

	handle(stream.Context(), stream)

	_ = stream.Close()
}

func reject(ws *websocket.Conn, reason Reject) {
	ctx, cancel := context.WithTimeout(context.Background(), handshakeTimeout)
	defer cancel()

	_ = ws.Write(ctx, websocket.MessageBinary, []byte{frameReject, byte(reason)})
	_ = ws.Close(websocket.StatusPolicyViolation, "rejected")
}
