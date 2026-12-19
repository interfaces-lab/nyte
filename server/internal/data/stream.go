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

// writeLimit is how long one frame may take to send before the stream's
// WebSocket is cut off.
const writeLimit = 10 * time.Second

// ResetError reports that a stream was reset, and why. A stream is reset when
// either side calls Reset, breaks the protocol, or loses the connection.
type ResetError struct {
	Reason string
}

// Error returns the reason the stream was reset.
func (e *ResetError) Error() string {
	return "the data stream was reset: " + e.Reason
}

var (
	errWriteAfterEnd = errors.New("the data stream's writing side was already ended")
	endFrame         = [1]byte{frameEnd}
	framePool        = sync.Pool{New: func() any { return new(frameBuffer) }}
)

// frameBuffer holds a frame: its type, a body of up to MaxChunk bytes, and
// one byte more, so that a frame too long fills it.
type frameBuffer [2 + MaxChunk]byte

// Stream is a [Bytes] stream: bytes both ways, with flow control. It is an
// io.ReadWriter, with WriteTo and ReadFrom that copy without a buffer of
// their own, so io.Copy uses them. One goroutine may read while another
// writes. The owner of a Stream calls Close or Reset when done with it.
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

// Read reads what the other side wrote. It returns io.EOF once the other side
// has sent END and everything before it has been read, and a [ResetError]
// once the stream was reset.
func (s *Stream) Read(p []byte) (int, error) {
	s.reading.Lock()
	defer s.reading.Unlock()

	chunk, err := s.next()
	if err != nil {
		return 0, err
	}
	n := copy(p, chunk)
	s.consume(n)
	return n, nil
}

// WriteTo writes what the other side writes to w, straight from the receive
// buffer, until the other side sends END. It returns the bytes written and
// nil at END, or the first error from w or the stream.
func (s *Stream) WriteTo(w io.Writer) (int64, error) {
	s.reading.Lock()
	defer s.reading.Unlock()

	var total int64
	for {
		chunk, err := s.next()
		if errors.Is(err, io.EOF) {
			return total, nil
		}
		if err != nil {
			return total, err
		}
		n, err := w.Write(chunk)
		total += int64(n)
		s.consume(n)
		if err == nil && n < len(chunk) {
			err = io.ErrShortWrite
		}
		if err != nil {
			return total, err
		}
	}
}

// next waits for bytes to read and returns those that lie in one piece in
// the ring, or io.EOF once the other side has sent END and all of it has been
// read. The receiver writes only past them, so they can be read after s.mu is
// unlocked.
func (s *Stream) next() ([]byte, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	for s.buffered == 0 && !s.ended && s.err == nil {
		s.changed.Wait()
	}
	switch {
	case s.err != nil:
		return nil, s.err
	case s.buffered == 0:
		return nil, io.EOF
	}
	return s.ring[s.head : s.head+min(s.buffered, len(s.ring)-s.head)], nil
}

// consume counts n bytes as read, and tells the other side once it has read
// a quarter of the window since it last did.
func (s *Stream) consume(n int) {
	s.mu.Lock()
	// Close lets the ring go once the stream has ended, which can be while
	// a read is between next and consume.
	if n > 0 && s.ring != nil {
		s.head = (s.head + n) % len(s.ring)
		s.buffered -= n
		if s.buffered == 0 {
			s.head = 0
		}
	}
	s.read += uint64(n) //nolint:gosec // G115: copy and write counts aren't negative.
	report := !s.ended && s.read-s.reported >= Window/4
	if report {
		s.reported = s.read
	}
	read := s.read
	s.mu.Unlock()

	if !report {
		return
	}
	s.sendMu.Lock()
	s.ackBuf[0] = frameAck
	binary.LittleEndian.PutUint64(s.ackBuf[1:], read)
	err := s.sendLocked(s.ackBuf[:])
	s.sendMu.Unlock()
	if err != nil {
		s.Reset("couldn't send: " + err.Error())
	}
}

// Write sends p, waiting while the other side has a [Window] of bytes it
// hasn't read. It fails after CloseWrite, and returns a [ResetError] once the
// stream was reset.
func (s *Stream) Write(p []byte) (int, error) {
	s.writing.Lock()
	defer s.writing.Unlock()

	buf := framePool.Get().(*frameBuffer)
	defer framePool.Put(buf)
	return s.write(buf, p)
}

// ReadFrom sends what it reads from r until r returns io.EOF, reading
// straight into the frames it sends. It doesn't send END.
func (s *Stream) ReadFrom(r io.Reader) (int64, error) {
	s.writing.Lock()
	defer s.writing.Unlock()

	buf := framePool.Get().(*frameBuffer)
	defer framePool.Put(buf)

	var total int64
	for {
		n, err := r.Read(buf[1 : 1+MaxChunk])
		sent, sendErr := s.write(buf, buf[1:1+n])
		total += int64(sent)
		switch {
		case sendErr != nil:
			return total, sendErr
		case errors.Is(err, io.EOF):
			return total, nil
		case err != nil:
			return total, err
		}
	}
}

// write sends p as DATA frames made in buf, which p may lie in, each as
// large as the other side's window allows. s.writing is held.
func (s *Stream) write(buf *frameBuffer, p []byte) (int, error) {
	buf[0] = frameData
	written := 0
	for len(p) > 0 {
		s.mu.Lock()
		for s.sent-s.theyRead >= Window && s.err == nil && !s.endedSent {
			s.changed.Wait()
		}
		err := s.err
		if err == nil && s.endedSent {
			err = errWriteAfterEnd
		}
		n := min(len(p), MaxChunk, int(Window-(s.sent-s.theyRead)))
		if err == nil {
			// Count the bytes before sending them, so an ACK that comes
			// back at once never counts more than was sent.
			s.sent += uint64(n)
		}
		s.mu.Unlock()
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

// CloseWrite sends END, which tells the other side no more bytes will come:
// its reads return io.EOF once it has read the rest. This side can go on
// reading. Calling it again does nothing.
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

// Reset ends the stream at once, closing the WebSocket with [CloseReset] and
// reason. Calls blocked on the stream return a [ResetError]. Resetting a
// stream that has already ended does nothing.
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
	closeReset(s.ws, reason)
}

// Close closes the stream and waits for its receiver to stop. It is a normal
// close when both sides have sent END and everything was read, and a reset
// otherwise. It returns the [ResetError] of a stream that was reset, and nil
// after a normal close.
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

// send sends frame, and resets the stream when it can't.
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

// sendLocked sends frame, cutting off the WebSocket when the write takes
// longer than writeLimit. s.sendMu is held.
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

// receive reads frames from the other side until the WebSocket closes or a
// frame breaks the protocol. It runs on a goroutine of its own for the life
// of the stream.
func (s *Stream) receive() {
	defer close(s.received)

	for {
		kind, r, err := s.ws.Reader(context.Background())
		if err != nil {
			s.lost(err)
			return
		}
		buf := framePool.Get().(*frameBuffer)
		n, err := io.ReadFull(r, buf[:])
		problem := ""
		switch {
		case err != nil && !errors.Is(err, io.EOF) && !errors.Is(err, io.ErrUnexpectedEOF):
			framePool.Put(buf)
			s.lost(err)
			return
		case kind != websocket.MessageBinary || n == 0:
			problem = "a data frame is a binary message that starts with its type"
		default:
			problem = s.take(buf[0], buf[1:n])
		}
		framePool.Put(buf)
		if problem != "" {
			s.Reset(problem)
			return
		}
	}
}

// take applies a frame of kind with body from the other side, and says what
// is wrong with it when it breaks the protocol.
func (s *Stream) take(kind byte, body []byte) string {
	s.mu.Lock()
	defer s.mu.Unlock()

	switch {
	case kind == frameData && s.ended:
		return "DATA came after END"
	case kind == frameData && len(body) > 0 && len(body) <= MaxChunk:
		if uint64(len(body)) > Window-(s.got-s.read) {
			return "DATA went past the window"
		}
		if len(s.ring)-s.buffered < len(body) {
			size := max(len(s.ring)*2, MaxChunk)
			for size < s.buffered+len(body) {
				size *= 2
			}
			grown := make([]byte, min(size, Window))
			first := copy(grown, s.ring[s.head:min(len(s.ring), s.head+s.buffered)])
			copy(grown[first:], s.ring[:s.buffered-first])
			s.ring, s.head = grown, 0
		}
		first := copy(s.ring[(s.head+s.buffered)%len(s.ring):], body)
		copy(s.ring, body[first:])
		s.buffered += len(body)
		s.got += uint64(len(body))
	case kind == frameAck && len(body) == ackLength-1:
		pos := binary.LittleEndian.Uint64(body)
		if pos > s.sent {
			return "ACK counted more than was sent"
		}
		s.theyRead = max(s.theyRead, pos)
	case kind == frameEnd && len(body) == 0 && !s.ended:
		s.ended = true
	default:
		return "a data frame was malformed"
	}
	s.changed.Broadcast()
	return ""
}

// lost records that the WebSocket failed with err. A normal close after both
// sides sent END closes the stream, and anything else resets it.
func (s *Stream) lost(err error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	switch {
	case s.err != nil:
	case websocket.CloseStatus(err) == websocket.StatusNormalClosure && s.ended && s.endedSent:
		s.closed = true
	default:
		s.err = resetBy(err)
	}

	s.changed.Broadcast()
	s.cancel()
}

// resetBy is the ResetError for a stream whose WebSocket failed with err,
// which isn't a normal close.
func resetBy(err error) *ResetError {
	closing, isClose := errors.AsType[websocket.CloseError](err)
	switch {
	case isClose && closing.Code == CloseReset:
		return &ResetError{Reason: closing.Reason}
	case isClose:
		return &ResetError{Reason: "the other side closed the stream before it finished"}
	default:
		return &ResetError{Reason: "lost the connection: " + err.Error()}
	}
}

// closeReset closes ws with CloseReset and as much of reason as a close
// frame holds.
func closeReset(ws *websocket.Conn, reason string) {
	_ = ws.Close(CloseReset, strings.ToValidUTF8(reason[:min(len(reason), maxReason)], ""))
}
