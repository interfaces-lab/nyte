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

type Limits struct {
	Quiet  time.Duration
	Answer time.Duration
	Stall  time.Duration

	asleep func() time.Duration
}

const (
	piece    = 16 << 10
	fragment = 32 << 10

	jump = time.Second
)

var started = time.Now()

// asleep returns how much longer the wall clock has run than the monotonic
// clock, which stops while the machine sleeps on macOS and Linux.
func asleep() time.Duration {
	now := time.Now()
	return now.Round(0).Sub(started.Round(0)) - now.Sub(started)
}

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

type Session struct {
	ws      *websocket.Conn
	conn    *watched
	watched chan struct{}
}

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

func (s *Session) Conn() *websocket.Conn { return s.ws }

func (s *Session) Close() {
	_ = s.conn.Close()
	<-s.watched
}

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

type watched struct {
	net.Conn
	start  time.Time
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

func (c *watched) arm() {
	c.dozed = c.asleep()
	c.lastProgress = c.progress.Load()
	if c.stalled == nil {
		c.stalled = time.AfterFunc(c.limit, c.stall)
	} else {
		c.stalled.Reset(c.limit)
	}
}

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
