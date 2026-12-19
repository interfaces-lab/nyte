// Package keepalive watches a WebSocket the server accepted: it pings a
// peer that has gone quiet and closes a connection whose writes stall,
// without dropping one whose machine was asleep.
package keepalive

import (
	"bufio"
	"context"
	"errors"
	"net"
	"net/http"
	"sync"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"
)

// Limits are the times a watched connection waits. Time the machine spends
// asleep doesn't count against them.
type Limits struct {
	// Quiet is how long the peer may send nothing before it is pinged.
	Quiet time.Duration
	// Answer is how long a ping waits for its pong.
	Answer time.Duration
	// Stall is how long a write may move no bytes before the connection
	// is closed.
	Stall time.Duration

	// asleep measures the time the machine has slept. Accept fills in the
	// real clocks, and tests put in a fake.
	asleep func() time.Duration
}

const (
	// piece is the most bytes a watched connection writes to the network at
	// once, so a slow write still shows progress between pieces.
	piece = 16 << 10
	// fragment is the largest message Write sends as one frame.
	fragment = 32 << 10

	// A wall clock this far ahead of the monotonic one means the machine slept.
	jump = time.Second
)

var started = time.Now()

// asleep returns how much longer the wall clock has run than the monotonic
// clock, which stops while the machine sleeps on macOS and Linux. It grows by
// every sleep, so a peer that went quiet across one gets another window to
// answer while the network comes back, instead of being dropped as the lid
// opens.
func asleep() time.Duration {
	now := time.Now()
	return now.Round(0).Sub(started.Round(0)) - now.Sub(started)
}

// Write sends message on ws as one message of kind. It splits a message
// longer than 32 KiB into fragments, so a ping or pong can go out between
// them instead of waiting for the whole message.
func Write(ctx context.Context, ws *websocket.Conn, kind websocket.MessageType, message []byte) error {
	if len(message) <= fragment {
		return ws.Write(ctx, kind, message)
	}

	w, err := ws.Writer(ctx, kind)
	if err != nil {
		return err
	}

	for len(message) > 0 {
		n := min(len(message), fragment)
		if _, err := w.Write(message[:n]); err != nil {
			return errors.Join(err, w.Close())
		}
		message = message[n:]
	}
	return w.Close()
}

// Session is a WebSocket that [Accept] upgraded, and the watchdog that keeps
// it alive while it is quiet. Close it on every path once the WebSocket is
// done: Close ends the watchdog, closes the connection under the WebSocket
// and waits for the watchdog to return.
type Session struct {
	ws      *websocket.Conn
	conn    *watched
	watched chan struct{}
}

// Accept upgrades an HTTP request to a WebSocket, as websocket.Accept does
// with opts, and starts a watchdog that holds the connection to limits. When
// the upgrade fails, Accept returns websocket.Accept's error, which has
// already answered the request. The caller closes the Session.
func Accept(w http.ResponseWriter, r *http.Request, opts *websocket.AcceptOptions, limits Limits) (*Session, error) {
	if limits.asleep == nil {
		limits.asleep = asleep
	}
	h := &hijacker{ResponseWriter: w, limits: limits}
	ws, err := websocket.Accept(h, r, opts)
	if err != nil {
		return nil, err
	}
	s := &Session{ws: ws, conn: h.conn, watched: make(chan struct{})}
	go func() {
		defer close(s.watched)
		h.conn.keepalive(ws, limits)
	}()
	return s, nil
}

// Conn returns the session's WebSocket.
func (s *Session) Conn() *websocket.Conn { return s.ws }

// Close ends the session. Close the WebSocket with a close frame first for a
// clean end. Otherwise Close cuts the connection off. It never waits on the
// network, because closing the connection ends whatever the watchdog was
// sending on it. Calling it again does nothing.
func (s *Session) Close() {
	_ = s.conn.Close()
	<-s.watched
}

// hijacker wraps the ResponseWriter that websocket.Accept hijacks, so the
// connection the WebSocket takes over is a watched one.
type hijacker struct {
	http.ResponseWriter
	limits Limits
	conn   *watched
}

func (h *hijacker) Hijack() (net.Conn, *bufio.ReadWriter, error) {
	raw, buffered, err := http.NewResponseController(h.ResponseWriter).Hijack()
	if err != nil {
		return nil, nil, err
	}
	if err := buffered.Flush(); err != nil {
		return nil, nil, errors.Join(err, raw.Close())
	}

	ctx, cancel := context.WithCancel(context.Background())
	h.conn = &watched{Conn: raw, start: time.Now(), limit: h.limits.Stall, asleep: h.limits.asleep, ctx: ctx, cancel: cancel}
	buffered.Writer.Reset(h.conn)
	return h.conn, buffered, nil
}

// watched is the network connection under a WebSocket. It notes when the
// peer last sent anything, and closes itself when a write moves no bytes for
// limit while the machine is awake.
type watched struct {
	net.Conn
	start time.Time
	// heard is when the peer last sent anything, as time since start.
	heard  atomic.Int64
	limit  time.Duration
	asleep func() time.Duration
	ctx    context.Context
	cancel context.CancelFunc

	mu           sync.Mutex
	writing      bool
	dozed        time.Duration
	lastProgress int64
	stalled      *time.Timer
	progress     atomic.Int64
}

func (c *watched) Read(p []byte) (int, error) {
	n, err := c.Conn.Read(p)
	if n > 0 {
		c.heard.Store(int64(time.Since(c.start)))
	}
	return n, err
}

func (c *watched) Write(p []byte) (int, error) {
	c.mu.Lock()
	c.writing = true
	c.arm()
	c.mu.Unlock()
	defer func() {
		c.mu.Lock()
		c.writing = false
		c.stalled.Stop()
		c.mu.Unlock()
	}()

	written := 0
	for written < len(p) {
		n, err := c.Conn.Write(p[written:min(len(p), written+piece)])
		if n > 0 {
			written += n
			c.progress.Add(int64(n))
		}
		if err != nil {
			return written, err
		}
	}
	return written, nil
}

// arm starts the stall timer for a write, noting the sleep and the progress
// so far. c.mu is held.
func (c *watched) arm() {
	c.dozed = c.asleep()
	c.lastProgress = c.progress.Load()
	if c.stalled == nil {
		c.stalled = time.AfterFunc(c.limit, c.stall)
	} else {
		c.stalled.Reset(c.limit)
	}
}

// stall runs when the stall timer fires. It closes c when the write in
// progress has moved no bytes since arm and the machine hasn't slept, and
// waits another limit otherwise.
func (c *watched) stall() {
	c.mu.Lock()
	defer c.mu.Unlock()

	switch {
	case !c.writing:
	case c.progress.Load() != c.lastProgress:
		c.arm()
	case c.asleep()-c.dozed > jump:
		c.arm()
	default:
		_ = c.Close()
	}
}

func (c *watched) Close() error {
	c.cancel()
	return c.Conn.Close()
}

// keepalive pings the peer once it has been quiet for limits.Quiet, and cuts
// ws off when no answer comes within limits.Answer. It lets the peer off when
// the machine slept or a write is still moving bytes. It returns when c
// closes.
func (c *watched) keepalive(ws *websocket.Conn, limits Limits) {
	defer c.cancel()

	quiet := time.NewTimer(limits.Quiet)
	defer quiet.Stop()
	dozed := limits.asleep()

	for {
		select {
		case <-c.ctx.Done():
			return
		case <-quiet.C:
		}

		if since := time.Since(c.start) - time.Duration(c.heard.Load()); since < limits.Quiet {
			quiet.Reset(limits.Quiet - since)
			continue
		}

		c.mu.Lock()
		writing := c.writing
		c.mu.Unlock()
		if writing {
			// A write is in progress, and the stall timer watches it. A ping
			// now would wait behind the write for coder/websocket's frame
			// lock, and the library closes a link whose ping waits 5s.
			quiet.Reset(limits.Quiet)
			continue
		}

		before := c.progress.Load()
		pinged := int64(time.Since(c.start))
		answer, cancel := context.WithTimeout(c.ctx, limits.Answer)
		pingErr := ws.Ping(answer)
		earlyFail := pingErr != nil && answer.Err() == nil
		if earlyFail && c.progress.Load() == before {
			<-answer.Done()
		}
		cancel()

		if c.ctx.Err() != nil {
			return
		}
		slept := limits.asleep()
		c.mu.Lock()
		writing = c.writing
		c.mu.Unlock()
		progressing := c.progress.Load() != before && (earlyFail || writing)
		if c.heard.Load() < pinged && slept-dozed <= jump && !progressing {
			_ = ws.CloseNow()
			return
		}
		dozed = slept
		quiet.Reset(limits.Quiet)
	}
}
