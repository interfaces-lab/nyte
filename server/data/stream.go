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

// ResetError reports that a stream terminated abnormally with Reason.
type ResetError struct {
	Reason string
}

func (e *ResetError) Error() string {
	return "the data stream was reset: " + e.Reason
}

var (
	errWriteAfterEnd = errors.New("the data stream's writing side was already ended")
	endFrame         = [1]byte{frameEnd}
	framePool        = sync.Pool{New: func() any { return new([1 + MaxChunk]byte) }}
)

// Stream is a bidirectional flow-controlled byte stream over a /api/data WebSocket.
type Stream struct {
	ws       *websocket.Conn
	ctx      context.Context
	cancel   context.CancelFunc
	received chan struct{}

	reading sync.Mutex
	writing sync.Mutex

	sendMu     sync.Mutex
	writeTimer *time.Timer
	ackBuf     [ackLength]byte

	mu        sync.Mutex
	changed   *sync.Cond
	ring      []byte
	head      int
	buffered  int
	got       uint64
	read      uint64
	reported  uint64
	ended     bool
	sent      uint64
	theyRead  uint64
	endedSent bool
	closed    bool
	err       error
}

func newStream(ctx context.Context, ws *websocket.Conn) *Stream {
	ws.SetReadLimit(1 + MaxChunk)
	s := &Stream{ws: ws, received: make(chan struct{})}
	s.ctx, s.cancel = context.WithCancel(ctx)
	s.changed = sync.NewCond(&s.mu)
	go s.receive() //nolint:gosec // G118: the reader lives as long as the connection, not as long as a request.
	return s
}

// Context returns a context that is canceled when the stream closes or resets.
func (s *Stream) Context() context.Context {
	return s.ctx
}

func (s *Stream) Read(p []byte) (int, error) {
	s.reading.Lock()
	defer s.reading.Unlock()

	s.mu.Lock()
	if ok, err := s.waitReadableLocked(); !ok {
		s.mu.Unlock()
		return 0, err
	}

	n := min(len(p), s.buffered)
	first := copy(p[:n], s.ring[s.head:min(len(s.ring), s.head+n)])
	if first < n {
		copy(p[first:n], s.ring[:n-first])
	}
	position, report := s.consumeLocked(n)
	s.mu.Unlock()

	if report {
		s.sendAck(position)
	}
	return n, nil
}

// WriteTo writes all remaining stream bytes directly from the receive ring to w.
func (s *Stream) WriteTo(w io.Writer) (int64, error) {
	s.reading.Lock()
	defer s.reading.Unlock()

	var total int64
	for {
		s.mu.Lock()
		ok, err := s.waitReadableLocked()
		if !ok {
			s.mu.Unlock()
			if errors.Is(err, io.EOF) {
				return total, nil
			}
			return total, err
		}
		chunk := s.ring[s.head : s.head+min(s.buffered, len(s.ring)-s.head)]
		s.mu.Unlock()

		nw, err := w.Write(chunk)
		total += int64(nw)

		s.mu.Lock()
		position, report := s.consumeLocked(nw)
		s.mu.Unlock()

		if report {
			s.sendAck(position)
		}
		if err != nil {
			return total, err
		}
		if nw < len(chunk) {
			return total, io.ErrShortWrite
		}
	}
}

func (s *Stream) waitReadableLocked() (bool, error) {
	for s.buffered == 0 && !s.ended && s.err == nil {
		s.changed.Wait()
	}
	if s.err != nil {
		return false, s.err
	}
	if s.buffered == 0 {
		return false, io.EOF
	}
	return true, nil
}

func (s *Stream) consumeLocked(n int) (uint64, bool) {
	if n > 0 {
		s.head = (s.head + n) % len(s.ring)
		s.buffered -= n
		if s.buffered == 0 {
			s.head = 0
		}
	}
	s.read += uint64(n) //nolint:gosec // G115: copy/write counts are non-negative.
	if s.ended || s.read-s.reported < Window/4 {
		return 0, false
	}
	s.reported = s.read
	return s.read, true
}

func (s *Stream) Write(p []byte) (int, error) {
	if len(p) == 0 {
		return 0, nil
	}
	s.writing.Lock()
	defer s.writing.Unlock()

	buf := framePool.Get().(*[1 + MaxChunk]byte)
	defer framePool.Put(buf)
	buf[0] = frameData

	written := 0
	for len(p) > 0 {
		n, err := s.reserveSend(len(p))
		if err != nil {
			return written, err
		}
		copy(buf[1:1+n], p[:n])
		if err := s.send(buf[:1+n]); err != nil {
			return written, err
		}
		written += n
		p = p[n:]
	}
	return written, nil
}

// ReadFrom reads from r directly into pooled 64 KiB frames and sends them on the stream.
func (s *Stream) ReadFrom(r io.Reader) (int64, error) {
	s.writing.Lock()
	defer s.writing.Unlock()

	buf := framePool.Get().(*[1 + MaxChunk]byte)
	defer framePool.Put(buf)
	buf[0] = frameData

	var total int64
	for {
		n, readErr := r.Read(buf[1:])
		for rem := n; rem > 0; {
			send, err := s.reserveSend(rem)
			if err != nil {
				return total, err
			}
			if err := s.send(buf[:1+send]); err != nil {
				return total, err
			}
			total += int64(send)
			rem -= send
			if rem > 0 {
				copy(buf[1:1+rem], buf[1+send:1+send+rem])
			}
		}
		if errors.Is(readErr, io.EOF) {
			return total, nil
		}
		if readErr != nil {
			return total, readErr
		}
	}
}

func (s *Stream) reserveSend(want int) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	for s.sent-s.theyRead >= Window && s.err == nil && !s.endedSent {
		s.changed.Wait()
	}
	if s.err != nil {
		return 0, s.err
	}
	if s.endedSent {
		return 0, errWriteAfterEnd
	}
	n := min(want, MaxChunk, int(Window-(s.sent-s.theyRead)))
	// Account for bytes before sending so an early peer ACK never exceeds s.sent.
	s.sent += uint64(n) //nolint:gosec // G115: n is positive and bounded by MaxChunk.
	return n, nil
}

// CloseWrite half-closes the outgoing side of the stream by sending an END frame.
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
	return s.send(endFrame[:])
}

// Reset aborts the stream and closes the WebSocket with CloseReset.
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

// Close closes the stream cleanly if both sides finished, or resets it otherwise.
func (s *Stream) Close() error {
	s.mu.Lock()
	finished := s.endedSent && s.ended && s.buffered == 0 && s.err == nil
	if finished {
		s.closed = true
	}
	s.mu.Unlock()

	if finished {
		_ = s.ws.Close(websocket.StatusNormalClosure, "")
	} else {
		s.Reset("the stream was closed before it finished")
	}

	<-s.received
	s.cancel()

	s.mu.Lock()
	s.ring = nil
	err := s.err
	s.mu.Unlock()
	return err
}

func (s *Stream) send(frame []byte) error {
	s.sendMu.Lock()
	err := s.sendLocked(frame)
	s.sendMu.Unlock()
	if err != nil {
		s.Reset("couldn't send: " + err.Error())
		s.mu.Lock()
		defer s.mu.Unlock()
		return s.err
	}
	return nil
}

func (s *Stream) sendAck(position uint64) {
	s.sendMu.Lock()
	s.ackBuf[0] = frameAck
	binary.LittleEndian.PutUint64(s.ackBuf[1:], position)
	err := s.sendLocked(s.ackBuf[:])
	s.sendMu.Unlock()
	if err != nil {
		s.Reset("couldn't send: " + err.Error())
	}
}

func (s *Stream) sendLocked(frame []byte) error {
	if s.writeTimer == nil {
		s.writeTimer = time.AfterFunc(writeLimit, func() { _ = s.ws.CloseNow() })
	} else {
		s.writeTimer.Reset(writeLimit)
	}
	err := s.ws.Write(context.Background(), websocket.MessageBinary, frame)
	s.writeTimer.Stop()
	return err
}

func (s *Stream) receive() {
	defer close(s.received)

	var (
		head [1]byte
		ack  [ackLength]byte
	)
	for {
		kind, r, err := s.ws.Reader(context.Background())
		if err != nil {
			s.lost(err)
			return
		}
		if kind != websocket.MessageBinary {
			s.Reset("a data frame is a binary message that starts with its type")
			return
		}
		if _, err := io.ReadFull(r, head[:]); err != nil {
			if errors.Is(err, io.EOF) {
				s.Reset("a data frame is a binary message that starts with its type")
				return
			}
			s.lost(err)
			return
		}

		var (
			problem string
			readErr error
			n       int
		)
		switch head[0] {
		case frameData:
			buf := framePool.Get().(*[1 + MaxChunk]byte)
			if n, readErr = readMessage(r, buf[:]); readErr == nil {
				problem = s.takeData(buf[:n])
			}
			framePool.Put(buf)
		case frameAck:
			if n, readErr = readMessage(r, ack[:]); readErr == nil {
				problem = s.takeControl(frameAck, n, ack[:])
			}
		case frameEnd:
			if n, readErr = readMessage(r, ack[:1]); readErr == nil {
				problem = s.takeControl(frameEnd, n, ack[:])
			}
		default:
			problem = "a data frame was malformed"
		}
		if readErr != nil {
			s.lost(readErr)
			return
		}
		if problem != "" {
			s.Reset(problem)
			return
		}
	}
}

func readMessage(r io.Reader, dst []byte) (int, error) {
	total := 0
	for total < len(dst) {
		n, err := r.Read(dst[total:])
		total += n
		if errors.Is(err, io.EOF) {
			return total, nil
		}
		if err != nil {
			return total, err
		}
	}
	return total, nil
}

func (s *Stream) takeControl(kind byte, n int, payload []byte) string {
	s.mu.Lock()
	defer s.mu.Unlock()

	switch {
	case kind == frameAck && n == ackLength-1:
		pos := binary.LittleEndian.Uint64(payload[:8])
		if pos > s.sent {
			return "ACK counted more than was sent"
		}
		s.theyRead = max(s.theyRead, pos)
	case kind == frameEnd && n == 0 && !s.ended:
		s.ended = true
	default:
		return "a data frame was malformed"
	}
	s.changed.Broadcast()
	return ""
}

func (s *Stream) takeData(data []byte) string {
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.ended {
		return "DATA came after END"
	}
	if len(data) == 0 || len(data) > MaxChunk {
		return "a data frame was malformed"
	}
	size := uint64(len(data))
	if size > Window-(s.got-s.read) {
		return "DATA went past the window"
	}

	if len(s.ring)-s.buffered < len(data) {
		need := s.buffered + len(data)
		capSize := max(len(s.ring)*2, MaxChunk)
		for capSize < need {
			capSize *= 2
		}
		next := make([]byte, min(capSize, Window))
		if s.buffered > 0 {
			first := copy(next, s.ring[s.head:min(len(s.ring), s.head+s.buffered)])
			copy(next[first:], s.ring[:s.buffered-first])
		}
		s.ring = next
		s.head = 0
	}

	tail := (s.head + s.buffered) % len(s.ring)
	first := copy(s.ring[tail:], data)
	copy(s.ring, data[first:])
	s.buffered += len(data)
	s.got += size
	s.changed.Broadcast()
	return ""
}

func (s *Stream) lost(err error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	closing, isClose := errors.AsType[websocket.CloseError](err)
	switch {
	case s.err != nil:
	case websocket.CloseStatus(err) == websocket.StatusNormalClosure && s.ended && s.endedSent:
		s.closed = true
	case isClose && closing.Code == CloseReset:
		s.err = &ResetError{Reason: closing.Reason}
	case isClose:
		s.err = &ResetError{Reason: "the other side closed the stream before it finished"}
	default:
		s.err = &ResetError{Reason: "lost the connection: " + err.Error()}
	}

	s.changed.Broadcast()
	s.cancel()
}
