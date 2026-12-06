package data

import (
	"context"
	"crypto/rand"
	"encoding/binary"
	"errors"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"

	"github.com/interfaces-lab/nyte/server/blocks"
	"github.com/interfaces-lab/nyte/server/proto"
)

const (
	retainLimit    = 2 * proto.DataWindow
	initRingCap    = 4 << 10
	maxWrite       = 64 << 10
	maxCloseReason = 123
	writeLimit     = 10 * time.Second
)

var (
	errReplaced    = errors.New("replaced by a newer connection")
	errClientEnded = errors.New("the client ended the stream")
)

type channel struct {
	server      *Server
	stream      blocks.Stream
	subprotocol string
	ring        []byte
	failure     string
	notify      chan struct{}
	drained     chan struct{}
	cancel      context.CancelCauseFunc
	stop        context.CancelFunc
	expiry      *time.Timer

	mu       sync.Mutex
	nonce    uint64
	token    proto.Key
	end      uint64
	acked    uint64
	attached uint64
	nextID   uint64
	ended    bool
	waiting  bool
}

func newChannel(s *Server, stream blocks.Stream, subprotocol string, stop context.CancelFunc) *channel {
	return &channel{
		server:      s,
		stream:      stream,
		subprotocol: subprotocol,
		stop:        stop,
		nonce:       newNonce(),
		token:       proto.NewKey(),
		notify:      make(chan struct{}, 1),
		drained:     make(chan struct{}, 1),
	}
}

func (ch *channel) pump(ctx context.Context) {
	apcPrefix := strconv.AppendUint([]byte("\x1b_nyte1;"), ch.nonce, 10)
	apcPrefix = append(apcPrefix, ';')

	for {
		if !ch.paced(ctx) {
			return
		}

		chunk, err := ch.stream.Next(ctx)
		if err != nil {
			ch.mu.Lock()
			ch.ended = true
			if failure, ok := errors.AsType[*blocks.StreamFailure](err); ok {
				ch.failure = failure.Message
			}
			ch.signalLocked()
			ch.mu.Unlock()

			return
		}

		ch.mu.Lock()
		ch.appendLocked(chunk.Bytes)
		if len(chunk.Meta) > 0 {
			ch.appendLocked(apcPrefix)
			ch.appendLocked(chunk.Meta)
			ch.appendLocked([]byte("\x1b\\"))
		}
		ch.signalLocked()
		ch.mu.Unlock()
	}
}

func (ch *channel) paced(ctx context.Context) bool {
	for {
		ch.mu.Lock()
		ahead := ch.end - ch.acked
		ch.mu.Unlock()

		if ahead < proto.DataWindow {
			return true
		}

		select {
		case <-ch.drained:
		case <-ctx.Done():
			return false
		}
	}
}

func (ch *channel) ack(position uint64) {
	ch.mu.Lock()
	ch.acked = max(ch.acked, min(position, ch.end))
	ch.mu.Unlock()

	select {
	case ch.drained <- struct{}{}:
	default:
	}
}

func (ch *channel) appendLocked(p []byte) {
	ch.end += uint64(len(p))
	if ch.end <= retainLimit {
		ch.reserveLocked(len(ch.ring) + len(p))
		ch.ring = append(ch.ring, p...)

		return
	}

	ch.reserveLocked(retainLimit)
	ch.ring = ch.ring[:retainLimit]
	p = p[len(p)-min(len(p), retainLimit):]
	written := copy(ch.ring[(ch.end-uint64(len(p)))%retainLimit:], p)
	copy(ch.ring, p[written:])
}

func (ch *channel) reserveLocked(n int) {
	if n <= cap(ch.ring) {
		return
	}

	next := make([]byte, len(ch.ring), min(max(n, 2*cap(ch.ring), initRingCap), retainLimit))
	copy(next, ch.ring)
	ch.ring = next
}

func (ch *channel) signalLocked() {
	if !ch.waiting {
		return
	}

	ch.waiting = false

	select {
	case ch.notify <- struct{}{}:
	default:
	}
}

func (ch *channel) checkPosition(position uint64) proto.RejectReason {
	ch.mu.Lock()
	defer ch.mu.Unlock()

	switch {
	case position > ch.end:
		return proto.RejectMalformed
	case ch.end-position > retainLimit:
		return proto.RejectUndercount
	}

	return proto.RejectNone
}

func (ch *channel) serve(ctx context.Context, ws *websocket.Conn, position uint64) {
	ctx, cancel := context.WithCancelCause(ctx)
	ch.ack(position)

	go func() {
		for {
			_, frame, err := ws.Read(ctx)
			if websocket.CloseStatus(err) == websocket.StatusNormalClosure {
				cancel(errClientEnded)

				return
			}

			if err != nil {
				cancel(err)

				return
			}

			acked, err := proto.DecodeAck(frame)
			if err != nil {
				cancel(err)

				return
			}

			ch.ack(acked)
		}
	}()

	id, token := ch.attach(cancel)
	keepAlive := true
	defer func() { ch.detach(id, keepAlive) }()

	welcome := proto.DataWelcome{Token: token, Grace: proto.DataGrace, Nonce: ch.nonce}
	if writeBinary(ctx, ws, welcome.Encode()) != nil {
		return
	}

	out := make([]byte, maxWrite)

	for {
		ch.mu.Lock()

		switch {
		case ch.end-position > retainLimit:
			ch.mu.Unlock()
			_ = ws.Close(proto.CloseDataBacklog, "backlog exhausted")

			return
		case position < ch.end:
			frame := out[:min(ch.end-position, maxWrite)]
			read := copy(frame, ch.ring[position%retainLimit:])
			copy(frame[read:], ch.ring)
			ch.mu.Unlock()

			if writeBinary(ctx, ws, frame) != nil {
				return
			}

			position += uint64(len(frame))

			continue
		case ch.ended:
			failure := ch.failure
			ch.mu.Unlock()
			keepAlive = false

			if failure != "" {
				_ = ws.Close(proto.CloseDataFailed, strings.ToValidUTF8(failure[:min(len(failure), maxCloseReason)], ""))
			} else {
				_ = ws.Close(websocket.StatusNormalClosure, "stream ended")
			}

			ch.server.forget(ch)
			_ = ch.stream.Close()

			return
		}

		ch.waiting = true
		ch.mu.Unlock()

		select {
		case <-ch.notify:
		case <-ctx.Done():
			switch cause := context.Cause(ctx); {
			case errors.Is(cause, errReplaced):
				_ = ws.Close(proto.CloseDataReplaced, errReplaced.Error())
			case errors.Is(cause, errClientEnded):
				keepAlive = false
				ch.server.forget(ch)
				_ = ch.stream.Close()
				_ = ws.CloseNow()
			default:
				_ = ws.CloseNow()
			}

			return
		}
	}
}

func (ch *channel) attach(cancel context.CancelCauseFunc) (uint64, proto.Key) {
	ch.mu.Lock()
	defer ch.mu.Unlock()

	if ch.cancel != nil {
		ch.cancel(errReplaced)
	}

	if ch.expiry != nil {
		ch.expiry.Stop()
		ch.expiry = nil
	}

	ch.nextID++
	ch.attached = ch.nextID
	ch.cancel = cancel

	return ch.attached, ch.token
}

func (ch *channel) detach(id uint64, keepAlive bool) {
	ch.mu.Lock()
	defer ch.mu.Unlock()

	if ch.attached != id {
		return
	}

	ch.cancel(context.Canceled)
	ch.attached = 0
	ch.cancel = nil

	if keepAlive && !ch.ended {
		ch.expiry = time.AfterFunc(proto.DataGrace, ch.expire)
	}
}

func (ch *channel) expire() {
	ch.mu.Lock()
	attached := ch.attached != 0
	ch.mu.Unlock()

	if attached {
		return
	}

	ch.server.forget(ch)
	_ = ch.stream.Close()
}

func writeBinary(ctx context.Context, ws *websocket.Conn, b []byte) error {
	ctx, cancel := context.WithTimeout(ctx, writeLimit)
	defer cancel()

	return ws.Write(ctx, websocket.MessageBinary, b)
}

func newNonce() uint64 {
	var b [8]byte

	for {
		_, _ = rand.Read(b[:])
		if n := binary.LittleEndian.Uint64(b[:]); n != 0 {
			return n
		}
	}
}
