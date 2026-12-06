package data

import (
	"context"
	"log/slog"
	"net/http"
	"slices"
	"sync"
	"time"

	"github.com/coder/websocket"

	"github.com/interfaces-lab/nyte/server/proto"
)

const handshakeTimeout = 5 * time.Second

type Server struct {
	tickets *Tickets
	log     *slog.Logger
	baseCtx context.Context

	mu       sync.Mutex
	channels map[proto.Key]*channel
}

func NewServer(ctx context.Context, tickets *Tickets, log *slog.Logger) *Server {
	return &Server{
		tickets:  tickets,
		log:      log,
		baseCtx:  ctx,
		channels: map[proto.Key]*channel{},
	}
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	subprotocols := proto.DataSubprotocols()

	ws, err := websocket.Accept(w, r, &websocket.AcceptOptions{
		Subprotocols:    subprotocols,
		CompressionMode: websocket.CompressionDisabled,
	})
	if err != nil {
		return
	}

	subprotocol := ws.Subprotocol()
	if !slices.Contains(subprotocols, subprotocol) {
		reject(r.Context(), ws, proto.RejectSubprotocol)

		return
	}

	readCtx, cancel := context.WithTimeout(r.Context(), handshakeTimeout)
	kind, frame, err := ws.Read(readCtx)
	cancel()
	if err != nil {
		_ = ws.CloseNow()

		return
	}

	h, err := proto.DecodeHandshake(frame)
	if kind != websocket.MessageBinary || err != nil {
		reject(r.Context(), ws, proto.RejectMalformed)

		return
	}

	switch h.Frame {
	case proto.FrameHello:
		s.serveHello(r.Context(), ws, h.Key, subprotocol)
	case proto.FrameResume:
		ch, position, reason := s.resume(h, subprotocol)
		if reason != proto.RejectNone {
			reject(r.Context(), ws, reason)

			return
		}

		ch.serve(r.Context(), ws, position)
	}
}

func (s *Server) serveHello(ctx context.Context, ws *websocket.Conn, key proto.Key, subprotocol string) {
	scope, reason := s.tickets.Redeem(key, subprotocol)
	if reason != proto.RejectNone {
		reject(ctx, ws, reason)

		return
	}

	if scope.Handle != nil {
		welcome := proto.DataWelcome{Token: proto.NewKey(), Nonce: newNonce()}.Encode()
		writeCtx, cancel := context.WithTimeout(ctx, handshakeTimeout)
		err := ws.Write(writeCtx, websocket.MessageBinary, welcome)
		cancel()
		if err != nil {
			scope.release()
			_ = ws.CloseNow()

			return
		}

		scope.Handle(ctx, ws)

		return
	}

	stream, err := scope.Open(ctx)
	if err != nil {
		scope.release()
		s.log.Info("open data stream", "client", scope.Client, "err", err)
		reject(ctx, ws, proto.RejectTicket)

		return
	}

	pumpCtx, stop := context.WithCancel(s.baseCtx)
	ch := newChannel(s, stream, subprotocol, stop)
	s.mu.Lock()
	s.channels[ch.token] = ch
	s.mu.Unlock()

	go ch.pump(pumpCtx)
	ch.serve(ctx, ws, 0)
}

func (s *Server) resume(h proto.Handshake, subprotocol string) (*channel, uint64, proto.RejectReason) {
	s.mu.Lock()
	ch := s.channels[h.Key]
	s.mu.Unlock()

	if ch == nil {
		return nil, 0, proto.RejectToken
	}

	if ch.subprotocol != subprotocol {
		return nil, 0, proto.RejectSubprotocol
	}

	if reason := ch.checkPosition(h.Position); reason != proto.RejectNone {
		return nil, 0, reason
	}

	s.rotate(ch)

	return ch, h.Position, proto.RejectNone
}

func (s *Server) rotate(ch *channel) {
	s.mu.Lock()
	defer s.mu.Unlock()
	ch.mu.Lock()
	defer ch.mu.Unlock()

	delete(s.channels, ch.token)
	ch.token = proto.NewKey()
	s.channels[ch.token] = ch
}

func (s *Server) forget(ch *channel) {
	s.mu.Lock()
	defer s.mu.Unlock()
	ch.mu.Lock()
	defer ch.mu.Unlock()

	if s.channels[ch.token] == ch {
		delete(s.channels, ch.token)
	}

	ch.stop()
}

func reject(ctx context.Context, ws *websocket.Conn, reason proto.RejectReason) {
	writeCtx, cancel := context.WithTimeout(ctx, handshakeTimeout)
	defer cancel()

	_ = ws.Write(writeCtx, websocket.MessageBinary, proto.EncodeReject(reason))
	_ = ws.Close(websocket.StatusPolicyViolation, "rejected")
}
