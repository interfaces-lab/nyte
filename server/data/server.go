package data

import (
	"context"
	"crypto/rand"
	"errors"
	"net/http"
	"slices"
	"sync"
	"time"

	"github.com/coder/websocket"

	"github.com/interfaces-lab/nyte/server/keepalive"
)

const handshakeTimeout = 5 * time.Second

var liveness = keepalive.Limits{Quiet: 30 * time.Second, Answer: 15 * time.Second, Stall: 10 * time.Second}

// Handler serves one redeemed binary data stream.
type Handler func(ctx context.Context, stream *Stream)

type issued struct {
	owner   context.Context
	handle  Handler
	expires time.Time
}

// Server issues single-use tickets and upgrades /api/data WebSockets into Streams.
type Server struct {
	ttl  time.Duration
	ctx  context.Context
	stop context.CancelFunc

	ticketMu sync.Mutex
	open     map[Ticket]issued
	issued   []Ticket

	mu      sync.Mutex
	stopped bool
	streams sync.WaitGroup
}

// New creates a data Server whose tickets expire after ttl.
func New(ctx context.Context, ttl time.Duration) *Server {
	s := &Server{ttl: ttl, open: map[Ticket]issued{}}
	s.ctx, s.stop = context.WithCancel(ctx)
	return s
}

// Issue mints a single-use ticket bound to owner's lifetime.
func (s *Server) Issue(owner context.Context, handle Handler) (Ticket, time.Time) {
	var ticket Ticket
	_, _ = rand.Read(ticket[:])

	s.ticketMu.Lock()
	defer s.ticketMu.Unlock()

	now := time.Now()
	expires := now.Add(s.ttl)

	drop := 0
	for drop < len(s.issued) {
		oldest, ok := s.open[s.issued[drop]]
		if ok && !now.After(oldest.expires) && oldest.owner.Err() == nil {
			break
		}
		delete(s.open, s.issued[drop])
		drop++
	}
	if drop > 0 {
		s.issued = slices.Delete(s.issued, 0, drop)
	}

	s.open[ticket] = issued{owner: owner, handle: handle, expires: expires}
	s.issued = append(s.issued, ticket)
	return ticket, expires
}

func (s *Server) redeem(ticket Ticket) (Handler, context.Context, bool) {
	s.ticketMu.Lock()
	found, ok := s.open[ticket]
	delete(s.open, ticket)
	s.ticketMu.Unlock()

	if !ok || time.Now().After(found.expires) || found.owner.Err() != nil {
		return nil, nil, false
	}
	return found.handle, found.owner, true
}

// Close rejects new streams, resets active ones, and waits for all handlers to finish.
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

	ws, err := keepalive.Accept(w, r, &websocket.AcceptOptions{
		Subprotocols:    []string{Bytes},
		CompressionMode: websocket.CompressionDisabled,
	}, liveness)
	if err != nil {
		return
	}
	if ws.Subprotocol() != Bytes {
		reject(ws, ErrRejectedSubprotocol)
		return
	}

	handle, owner, ok := s.handshake(r.Context(), ws)
	if !ok {
		return
	}

	stream := newStream(s.ctx, ws)
	defer context.AfterFunc(s.ctx, func() { stream.Reset("the Nyte server is stopping") })()
	defer context.AfterFunc(owner, func() { stream.Reset("the connection that asked for the stream closed") })()
	defer context.AfterFunc(r.Context(), func() {
		if cause := context.Cause(r.Context()); !errors.Is(cause, context.Canceled) {
			stream.Reset(cause.Error())
			return
		}
		stream.Reset("the server stopped listening where this stream came in")
	})()

	handle(stream.Context(), stream)
	_ = stream.Close()
}

func (s *Server) handshake(reqCtx context.Context, ws *websocket.Conn) (Handler, context.Context, bool) {
	ctx, cancel := context.WithTimeout(reqCtx, handshakeTimeout)
	defer cancel()
	defer context.AfterFunc(s.ctx, cancel)()

	kind, hello, err := ws.Read(ctx)
	if err != nil {
		_ = ws.CloseNow()
		return nil, nil, false
	}
	if kind != websocket.MessageBinary || len(hello) != helloLength || hello[0] != frameHello {
		reject(ws, ErrRejectedMalformed)
		return nil, nil, false
	}

	handle, owner, ok := s.redeem(Ticket(hello[1:]))
	if !ok {
		reject(ws, ErrRejectedTicket)
		return nil, nil, false
	}

	if err := ws.Write(ctx, websocket.MessageBinary, []byte{frameWelcome}); err != nil {
		_ = ws.CloseNow()
		return nil, nil, false
	}
	return handle, owner, true
}

func reject(ws *websocket.Conn, reason RejectError) {
	ctx, cancel := context.WithTimeout(context.Background(), handshakeTimeout)
	defer cancel()
	_ = ws.Write(ctx, websocket.MessageBinary, []byte{frameReject, byte(reason)})
	_ = ws.Close(websocket.StatusPolicyViolation, "rejected")
}
