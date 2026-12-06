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

// writeLimit is how long one frame may take to go out. The other side reads
// all the time, whatever its own reader is doing, so a write that takes
// longer than this is a connection that has stopped.
const writeLimit = 10 * time.Second

// ResetError is why a stream ended before both sides finished it.
type ResetError struct {
	Reason string
}

func (e *ResetError) Error() string {
	return "the data stream was reset: " + e.Reason
}

var errWriteAfterEnd = errors.New("the data stream's writing side was already ended")

// Stream is one byte stream in each direction over /api/data. One goroutine
// may read while another writes.
type Stream struct {
	ws *websocket.Conn

	// ctx ends with the stream, however it ends.
	ctx    context.Context
	cancel context.CancelFunc

	// received closes when the stream stops reading frames.
	received chan struct{}

	// writing keeps DATA and END in the order they were written.
	writing sync.Mutex
	chunk   []byte

	mu      sync.Mutex
	changed *sync.Cond

	// What came in: chunks not read yet, how many bytes came and were read,
	// and the last count acknowledged.
	chunks   [][]byte
	got      int
	read     int
	reported int
	ended    bool

	// What went out: how many bytes were sent, and the other side's count
	// of the ones it has read.
	sent      int
	theyRead  int
	endedSent bool

	// closed is a WebSocket closed after both sides finished; err is why the
	// stream was reset.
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

// Context ends when the stream does.
func (s *Stream) Context() context.Context {
	return s.ctx
}

// Read reads what the other side wrote, and io.EOF once it has ended its
// writing and all of it has been read. After a reset it returns a
// *ResetError, and what hadn't been read is dropped, as TCP drops it.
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

	// A sender that has ended needs no more room. Otherwise it hears about
	// every quarter of the window read, so it is never left waiting on a
	// window that has room.
	position, report := s.read, !s.ended && s.read-s.reported >= Window/4
	if report {
		s.reported = position
	}

	s.mu.Unlock()

	// A failed send resets the stream, which the next call reports.
	if report {
		_ = s.send(encodeAck(position))
	}

	return n, nil
}

// Write sends p, waiting while the other side has Window bytes it hasn't
// read yet.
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

		// Counted before it goes out, so an ACK for it is never ahead of it.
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

// CloseWrite tells the other side nothing more is coming, as a TCP
// half-close does. Reading goes on.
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

// Reset ends the stream at once and tells the other side why. Reading and
// writing on both sides fail with a *ResetError. A stream that has already
// ended stays as it ended.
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

// Close ends the stream. Once both sides have ended their writing and
// everything sent here has been read, it closes the connection cleanly;
// otherwise it resets the stream. It returns the reset, if the stream was.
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

// receive reads frames until the connection ends.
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

// take applies one frame from the other side, or says what was wrong with it.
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

// lost records why the connection ended. A clean close is only clean once
// both sides have ended their writing.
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
