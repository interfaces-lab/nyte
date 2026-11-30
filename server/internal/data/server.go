package data

import (
	"context"
	"errors"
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
	ctx     context.Context

	mu       sync.Mutex
	channels map[proto.Key]*channel
}

func NewServer(ctx context.Context, tickets *Tickets, log *slog.Logger) *Server {
	return &Server{tickets: tickets, log: log, ctx: ctx, channels: map[proto.Key]*channel{}}
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	ws, err := websocket.Accept(w, r, &websocket.AcceptOptions{
		Subprotocols:    proto.DataSubprotocols,
		CompressionMode: websocket.CompressionDisabled,
	})
	if err != nil {
		return
	}
	subprotocol := ws.Subprotocol()
	if !slices.Contains(proto.DataSubprotocols, subprotocol) {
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

	if h.Frame == proto.FrameHello {
		scope, reason := s.tickets.Redeem(h.Key, subprotocol)
		if reason != nil {
			reject(r.Context(), ws, *reason)
			return
		}
		if scope.Handle != nil {
			welcome := proto.DataWelcome{Token: proto.NewKey(), Nonce: newNonce()}.Encode()
			writeCtx, writeCancel := context.WithTimeout(r.Context(), handshakeTimeout)
			err = ws.Write(writeCtx, websocket.MessageBinary, welcome)
			writeCancel()
			if err != nil {
				scope.release()
				_ = ws.CloseNow()
				return
			}
			scope.Handle(r.Context(), ws)
			return
		}
		stream, openErr := scope.Open(r.Context())
		if openErr != nil {
			scope.release()
			s.log.Info("open data stream", "client", scope.Client, "err", openErr)
			reject(r.Context(), ws, proto.RejectTicket)
			return
		}
		ch := newChannel(s, stream, subprotocol)
		pumpCtx, stop := context.WithCancel(s.ctx)
		ch.stop = stop
		s.mu.Lock()
		s.channels[ch.token] = ch
		s.mu.Unlock()
		go ch.pump(pumpCtx)
		ch.serve(r.Context(), ws, 0)
		return
	}

	ch, position, reason := s.resume(h, subprotocol)
	if reason != nil {
		reject(r.Context(), ws, *reason)
		return
	}
	ch.serve(r.Context(), ws, position)
}

func (s *Server) resume(h proto.Handshake, subprotocol string) (*channel, uint64, *proto.RejectReason) {
	s.mu.Lock()
	ch := s.channels[h.Key]
	s.mu.Unlock()
	if ch == nil {
		return nil, 0, new(proto.RejectToken)
	}
	if ch.subprotocol != subprotocol {
		return nil, 0, new(proto.RejectSubprotocol)
	}
	if reason := ch.checkPosition(h.Position); reason != nil {
		return nil, 0, reason
	}
	s.rotate(ch)
	return ch, h.Position, nil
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
	if ch.stop != nil {
		ch.stop()
	}
}

func reject(ctx context.Context, ws *websocket.Conn, reason proto.RejectReason) {
	writeCtx, cancel := context.WithTimeout(ctx, handshakeTimeout)
	defer cancel()
	_ = ws.Write(writeCtx, websocket.MessageBinary, proto.EncodeReject(reason))
	_ = ws.Close(websocket.StatusPolicyViolation, "rejected")
}

var (
	errReplaced    = errors.New("replaced by a newer connection")
	errClientEnded = errors.New("the client ended the stream")
)
