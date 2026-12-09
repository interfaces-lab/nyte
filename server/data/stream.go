package data

import (
	"context"
	"encoding/binary"
	"errors"
	"io"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"
)

const writeLimit = 10 * time.Second

type ResetError struct {
	Reason string
}

func (e *ResetError) Error() string {
	return "the data stream was reset: " + e.Reason
}

var errWriteAfterEnd = errors.New("the data stream's writing side was already ended")

type Stream struct {
	ws *websocket.Conn

	ctx    context.Context
	cancel context.CancelFunc

	received chan struct{}

	writing sync.Mutex
	chunk   []byte

	mu      sync.Mutex
	changed *sync.Cond

	chunks   [][]byte
	got      int
	read     int
	reported int
	ended    bool

	sent      int
	theyRead  int
	endedSent bool

	closed bool
	err    error
}

func newStream(ctx context.Context, ws *websocket.Conn) *Stream {
	ws.SetReadLimit(1 + MaxChunk)

	s := &Stream{ws: ws, received: make(chan struct{})}
	s.ctx, s.cancel = context.WithCancel(ctx)
	s.changed = sync.NewCond(&s.mu)

	go s.receive() //nolint:gosec // G118: the reader lives as long as the connection, not as long as a request.

	return s
}

func (s *Stream) Context() context.Context {
	return s.ctx
}

func (s *Stream) Read(p []byte) (int, error) {
	s.mu.Lock()

	for len(s.chunks) == 0 && !s.ended && s.err == nil {
		s.changed.Wait()
	}

	if s.err != nil {
		err := s.err
		s.mu.Unlock()

		return 0, err
	}

	if len(s.chunks) == 0 {
		s.mu.Unlock()

		return 0, io.EOF
	}

	n := copy(p, s.chunks[0])
	if s.chunks[0] = s.chunks[0][n:]; len(s.chunks[0]) == 0 {
		s.chunks[0] = nil
		s.chunks = s.chunks[1:]
	}

	s.read += n

	position, report := s.read, !s.ended && s.read-s.reported >= Window/4
	if report {
		s.reported = position
	}

	s.mu.Unlock()

	if report {
		_ = s.send(encodeAck(position))
	}

	return n, nil
}

func (s *Stream) Write(p []byte) (int, error) {
	s.writing.Lock()
	defer s.writing.Unlock()

	if s.chunk == nil {
		s.chunk = make([]byte, 1+MaxChunk)
		s.chunk[0] = frameData
	}

	written := 0

	for len(p) > 0 {
		s.mu.Lock()

		for s.sent-s.theyRead >= Window && s.err == nil {
			s.changed.Wait()
		}

		switch {
		case s.err != nil:
			err := s.err
			s.mu.Unlock()

			return written, err
		case s.endedSent:
			s.mu.Unlock()

			return written, errWriteAfterEnd
		}

		n := min(len(p), MaxChunk, Window-(s.sent-s.theyRead))

		s.sent += n
		s.mu.Unlock()

		frame := s.chunk[:1+n]
		copy(frame[1:], p[:n])

		if err := s.send(frame); err != nil {
			return written, err
		}

		written += n
		p = p[n:]
	}

	return written, nil
}

func (s *Stream) CloseWrite() error {
	s.writing.Lock()
	defer s.writing.Unlock()

	s.mu.Lock()
	err, already := s.err, s.endedSent
	s.endedSent = true
	s.mu.Unlock()

	if err != nil || already {
		return err
	}

	return s.send([]byte{frameEnd})
}

func (s *Stream) Reset(reason string) {
	s.mu.Lock()

	if s.err != nil || s.closed {
		s.mu.Unlock()

		return
	}

	s.err = &ResetError{Reason: reason}
	s.changed.Broadcast()
	s.mu.Unlock()

	s.cancel()

	_ = s.ws.Close(CloseReset, strings.ToValidUTF8(reason[:min(len(reason), maxReason)], ""))
}

func (s *Stream) Close() error {
	s.mu.Lock()
	finished := s.endedSent && s.ended && len(s.chunks) == 0 && s.err == nil
	s.mu.Unlock()

	if finished {
		_ = s.ws.Close(websocket.StatusNormalClosure, "")
	} else {
		s.Reset("the stream was closed before it finished")
	}

	<-s.received
	s.cancel()

	s.mu.Lock()
	defer s.mu.Unlock()

	return s.err
}

func (s *Stream) send(frame []byte) error {
	ctx, cancel := context.WithTimeout(context.Background(), writeLimit)
	defer cancel()

	if err := s.ws.Write(ctx, websocket.MessageBinary, frame); err != nil {
		s.Reset("couldn't send: " + err.Error())

		s.mu.Lock()
		defer s.mu.Unlock()

		return s.err
	}

	return nil
}

func (s *Stream) receive() {
	defer close(s.received)

	for {
		kind, frame, err := s.ws.Read(context.Background())
		if err != nil {
			s.lost(err)

			return
		}

		if problem := s.take(kind, frame); problem != "" {
			s.Reset(problem)

			return
		}
	}
}

func (s *Stream) take(kind websocket.MessageType, frame []byte) string {
	if kind != websocket.MessageBinary || len(frame) == 0 {
		return "a data frame is a binary message that starts with its type"
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	switch {
	case frame[0] == frameData && s.ended:
		return "DATA came after END"
	case frame[0] == frameData && len(frame) > 1:
		if s.got+len(frame)-1-s.read > Window {
			return "DATA went past the window"
		}

		s.chunks = append(s.chunks, frame[1:])
		s.got += len(frame) - 1
	case frame[0] == frameAck && len(frame) == ackLength:
		position := binary.LittleEndian.Uint64(frame[1:])
		if position > uint64(s.sent) { //nolint:gosec // G115: a count of bytes sent is never negative.
			return "ACK counted more than was sent"
		}

		s.theyRead = max(s.theyRead, int(position)) //nolint:gosec // G115: position is at most sent, an int.
	case frame[0] == frameEnd && len(frame) == 1 && !s.ended:
		s.ended = true
	default:
		return "a data frame was malformed"
	}

	s.changed.Broadcast()

	return ""
}

func (s *Stream) lost(err error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	var closing websocket.CloseError

	switch {
	case s.err != nil:
	case websocket.CloseStatus(err) == websocket.StatusNormalClosure && s.ended && s.endedSent:
		s.closed = true
	case errors.As(err, &closing) && closing.Code == CloseReset:
		s.err = &ResetError{Reason: closing.Reason}
	case errors.As(err, &closing):
		s.err = &ResetError{Reason: "the other side closed the stream before it finished"}
	default:
		s.err = &ResetError{Reason: "lost the connection: " + err.Error()}
	}

	s.changed.Broadcast()
	s.cancel()
}
