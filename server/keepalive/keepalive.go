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
	Quiet time.Duration

	Answer time.Duration

	Stall time.Duration
}

const (
	piece = 16 << 10

	fragment = 32 << 10
)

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
	taker, ok := h.ResponseWriter.(http.Hijacker)
	if !ok {
		return nil, nil, errors.New("the HTTP server can't hand over its connection")
	}

	raw, buffered, err := taker.Hijack()
	if err != nil {
		return nil, nil, err
	}

	if err := buffered.Flush(); err != nil {
		return nil, nil, errors.Join(err, raw.Close())
	}

	h.conn = &watched{Conn: raw, start: time.Now(), limit: h.stall, closed: make(chan struct{})}
	h.conn.stalled = time.AfterFunc(h.stall, func() { _ = h.conn.Close() })
	h.conn.stalled.Stop()
	buffered.Writer.Reset(h.conn)

	return h.conn, buffered, nil
}

type watched struct {
	net.Conn

	start time.Time
	heard atomic.Int64

	limit   time.Duration
	stalled *time.Timer

	once   sync.Once
	closed chan struct{}
}

func (c *watched) Read(p []byte) (int, error) {
	n, err := c.Conn.Read(p)
	if n > 0 {
		c.heard.Store(int64(time.Since(c.start)))
	}

	return n, err
}

func (c *watched) Write(p []byte) (int, error) {
	defer c.stalled.Stop()

	written := 0

	for written < len(p) {
		c.stalled.Reset(c.limit)

		n, err := c.Conn.Write(p[written:min(len(p), written+piece)])
		written += n

		if err != nil {
			return written, err
		}
	}

	return written, nil
}

func (c *watched) Close() error {
	c.once.Do(func() { close(c.closed) })

	return c.Conn.Close()
}

func (c *watched) keepalive(ws *websocket.Conn, limits Limits) {
	quiet := time.NewTimer(limits.Quiet)
	defer quiet.Stop()

	for {
		select {
		case <-c.closed:
			return
		case <-quiet.C:
		}

		since := time.Since(c.start) - time.Duration(c.heard.Load())
		if since < limits.Quiet {
			quiet.Reset(limits.Quiet - since)

			continue
		}

		pinged := int64(time.Since(c.start))
		answer, cancel := context.WithTimeout(context.Background(), limits.Answer)

		if ws.Ping(answer) != nil {
			select {
			case <-answer.Done():
			case <-c.closed:
			}
		}

		cancel()

		if c.heard.Load() < pinged {
			_ = ws.CloseNow()

			return
		}

		quiet.Reset(limits.Quiet)
	}
}
