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

	"github.com/interfaces-lab/nyte/server/internal/keepalive"
)

const handshakeTimeout = 5 * time.Second

// liveness is how the server watches a stream's WebSocket for a client that
// has gone away. The package's tests shorten it.
var liveness = keepalive.Limits{Quiet: 30 * time.Second, Answer: 15 * time.Second, Stall: 10 * time.Second}

// Handler serves the [Stream] a ticket opened. ctx ends when the stream
// closes or resets. The stream closes when the handler returns.
type Handler func(ctx context.Context, stream *Stream)

// issued is what a ticket opens: the subprotocol it was issued for, the
// handler that serves it, and how long it can be redeemed.
type issued struct {
	owner       context.Context
	subprotocol string
	bytes       Handler
	messages    MessageHandler
	expires     time.Time
}

// Server issues tickets and serves the streams they open. It is the
// http.Handler of [Path]. It is safe for concurrent use.
type Server struct {
	ttl  time.Duration
	ctx  context.Context
	stop context.CancelFunc

	ticketMu sync.Mutex
	open     map[Ticket]issued
	// issued lists the open tickets, oldest first, so issue can drop the
	// expired ones from the front.
	issued []Ticket

	mu      sync.Mutex
	stopped bool
	streams sync.WaitGroup
}

// New returns a Server whose tickets expire after ttl, such as [TicketTTL].
// Its streams reset when ctx ends. The caller calls Close when it is done.
func New(ctx context.Context, ttl time.Duration) *Server {
	s := &Server{ttl: ttl, open: map[Ticket]issued{}}
	s.ctx, s.stop = context.WithCancel(ctx)
	return s
}

// Issue returns a ticket for a [Bytes] stream that handle serves, and when it
// expires. owner is usually the context of the connection that asked for the
// ticket. The ticket can't be redeemed once owner ends, and the stream it
// opened resets then.
func (s *Server) Issue(owner context.Context, handle Handler) (Ticket, time.Time) {
	return s.issue(issued{owner: owner, subprotocol: Bytes, bytes: handle})
}

// IssueMessages returns a ticket for a [Messages] stream of subprotocol, such
// as [Terminal], that handle serves, and when it expires. owner works as it
// does for Issue.
func (s *Server) IssueMessages(owner context.Context, subprotocol string, handle MessageHandler) (Ticket, time.Time) {
	return s.issue(issued{owner: owner, subprotocol: subprotocol, messages: handle})
}

// issue files entry under a new random ticket. First it drops the oldest
// tickets that expired or whose owner ended, so unredeemed tickets don't pile
// up.
func (s *Server) issue(entry issued) (Ticket, time.Time) {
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

	entry.expires = expires
	s.open[ticket] = entry
	s.issued = append(s.issued, ticket)
	return ticket, expires
}

// Close refuses new streams, resets the open ones and waits for their
// handlers to return.
func (s *Server) Close() {
	s.mu.Lock()
	s.stopped = true
	s.mu.Unlock()

	s.stop()
	s.streams.Wait()
}

// ServeHTTP upgrades a request to a WebSocket, redeems the ticket in its
// HELLO and serves the stream to the handler the ticket was issued for. The
// stream resets when the Server closes, when the ticket's owner ends, or when
// the HTTP server stops serving the request.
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

	session, err := keepalive.Accept(w, r, &websocket.AcceptOptions{
		Subprotocols:    []string{Bytes, Terminal},
		CompressionMode: websocket.CompressionDisabled,
	}, liveness)
	if err != nil {
		return
	}
	defer session.Close()
	ws := session.Conn()
	if ws.Subprotocol() == "" {
		reject(ws, ErrRejectedSubprotocol)
		return
	}

	entry, hello, ok := s.handshake(r.Context(), ws)
	if !ok {
		return
	}

	var (
		stream interface{ Reset(reason string) }
		serve  func()
	)
	if entry.bytes != nil {
		bytes := newStream(s.ctx, ws)
		stream, serve = bytes, func() {
			entry.bytes(bytes.Context(), bytes)
			_ = bytes.Close()
		}
	} else {
		messages := newMessages(s.ctx, ws, helloLimit)
		stream, serve = messages, func() {
			entry.messages(messages.Context(), hello, messages)
			_ = messages.Close()
		}
	}

	defer context.AfterFunc(s.ctx, func() { stream.Reset("the Nyte server is stopping") })()
	defer context.AfterFunc(entry.owner, func() { stream.Reset("the connection that asked for the stream closed") })()
	defer context.AfterFunc(r.Context(), func() {
		if cause := context.Cause(r.Context()); !errors.Is(cause, context.Canceled) {
			stream.Reset(cause.Error())
			return
		}
		stream.Reset("the server stopped listening where this stream came in")
	})()

	serve()
}

// handshake redeems the ticket in the client's HELLO and answers WELCOME, or
// REJECT with the reason. A HELLO for a message subprotocol can carry more
// after the ticket, which is returned as hello. It reports false when the
// stream can't go on, having closed the WebSocket.
func (s *Server) handshake(reqCtx context.Context, ws *websocket.Conn) (issued, []byte, bool) {
	ctx, cancel := context.WithTimeout(reqCtx, handshakeTimeout)
	defer cancel()
	defer context.AfterFunc(s.ctx, cancel)()

	ws.SetReadLimit(helloLimit)
	kind, hello, err := ws.Read(ctx)
	if err != nil {
		_ = ws.CloseNow()
		return issued{}, nil, false
	}
	plain := ws.Subprotocol() == Bytes
	if kind != websocket.MessageBinary || len(hello) < helloLength || hello[0] != frameHello || plain && len(hello) != helloLength {
		reject(ws, ErrRejectedMalformed)
		return issued{}, nil, false
	}

	ticket := Ticket(hello[1:helloLength])
	s.ticketMu.Lock()
	entry, ok := s.open[ticket]
	delete(s.open, ticket)
	s.ticketMu.Unlock()
	if !ok || time.Now().After(entry.expires) || entry.owner.Err() != nil {
		reject(ws, ErrRejectedTicket)
		return issued{}, nil, false
	}
	if entry.subprotocol != ws.Subprotocol() {
		reject(ws, ErrRejectedSubprotocol)
		return issued{}, nil, false
	}

	if err := ws.Write(ctx, websocket.MessageBinary, []byte{frameWelcome}); err != nil {
		_ = ws.CloseNow()
		return issued{}, nil, false
	}
	return entry, hello[helloLength:], true
}

// reject sends REJECT with reason and closes ws.
func reject(ws *websocket.Conn, reason RejectError) {
	ctx, cancel := context.WithTimeout(context.Background(), handshakeTimeout)
	defer cancel()
	_ = ws.Write(ctx, websocket.MessageBinary, []byte{frameReject, byte(reason)})
	_ = ws.Close(websocket.StatusPolicyViolation, "rejected")
}
