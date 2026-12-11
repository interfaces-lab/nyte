package keepalive

import (
	"bufio"
	"context"
	"errors"
	"net"
	"net/http"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"
)

// Limits configures idle ping and stalled-write timeouts for a WebSocket connection.
type Limits struct {
	Quiet  time.Duration
	Answer time.Duration
	Stall  time.Duration
}

const (
	piece    = 16 << 10
	fragment = 32 << 10
)

// Write sends message on ws, fragmenting large payloads so control frames can interleave.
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

// Accept upgrades an HTTP request to a WebSocket monitored by limits.
func Accept(w http.ResponseWriter, r *http.Request, opts *websocket.AcceptOptions, limits Limits) (*websocket.Conn, error) {
	taken := &hijacker{ResponseWriter: w, stall: limits.Stall}
	ws, err := websocket.Accept(taken, r, opts)
	if err != nil {
		return nil, err
	}
	go taken.conn.keepalive(ws, limits)
	return ws, nil
}

type hijacker struct {
	http.ResponseWriter
	stall time.Duration
	conn  *watched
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
	h.conn = &watched{Conn: raw, start: time.Now(), limit: h.stall, ctx: ctx, cancel: cancel}
	buffered.Writer.Reset(h.conn)
	return h.conn, buffered, nil
}

type watched struct {
	net.Conn
	start   time.Time
	heard   atomic.Int64
	limit   time.Duration
	stalled *time.Timer
	ctx     context.Context
	cancel  context.CancelFunc
}

func (c *watched) Read(p []byte) (int, error) {
	n, err := c.Conn.Read(p)
	if n > 0 {
		c.heard.Store(int64(time.Since(c.start)))
	}
	return n, err
}

func (c *watched) Write(p []byte) (int, error) {
	if len(p) == 0 {
		return 0, nil
	}
	if c.stalled == nil {
		c.stalled = time.AfterFunc(c.limit, func() { _ = c.Close() })
	} else {
		c.stalled.Reset(c.limit)
	}
	defer c.stalled.Stop()

	written := 0
	for written < len(p) {
		if written > 0 {
			c.stalled.Reset(c.limit)
		}
		n, err := c.Conn.Write(p[written:min(len(p), written+piece)])
		written += n
		if err != nil {
			return written, err
		}
	}
	return written, nil
}

func (c *watched) Close() error {
	c.cancel()
	return c.Conn.Close()
}

func (c *watched) keepalive(ws *websocket.Conn, limits Limits) {
	defer c.cancel()

	quiet := time.NewTimer(limits.Quiet)
	defer quiet.Stop()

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

		pinged := int64(time.Since(c.start))
		answer, cancel := context.WithTimeout(c.ctx, limits.Answer)
		if ws.Ping(answer) != nil {
			<-answer.Done()
		}
		cancel()

		if c.ctx.Err() != nil {
			return
		}
		if c.heard.Load() < pinged {
			_ = ws.CloseNow()
			return
		}
		quiet.Reset(limits.Quiet)
	}
}
