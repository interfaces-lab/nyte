// Package keepalive accepts WebSockets on connections it watches. A peer that
// has sent nothing for a while is pinged, and one that then stays silent is
// dropped, so a phone that went to sleep or out of Wi-Fi is noticed in
// seconds, not when TCP gives up on it, which on the tailnet takes hours. A
// write fails only once it stops moving bytes, so a large message to a peer
// on a slow link goes out, and one to a peer that stopped reading doesn't
// hold the connection.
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

// Limits are how long a peer may go without a sign of life.
type Limits struct {
	// Quiet is how long a peer may send nothing before it is pinged.
	Quiet time.Duration

	// Answer is how long a pinged peer then has to send anything at all.
	Answer time.Duration

	// Stall is how long a write may go without moving a byte before the
	// connection is dropped.
	Stall time.Duration
}

const (
	// piece is the most a write hands the connection at once, so progress
	// is seen within a large message. It is one TLS record.
	piece = 16 << 10

	// fragment is the most Write puts in one frame.
	fragment = 32 << 10
)

// Write sends one message. A large one goes out as several frames, so a
// ping or a close can pass between them.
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

// Accept is websocket.Accept on a watched connection. The caller reads the
// connection for as long as it is open, as a pong is read only while a read
// is in progress. Any byte from the peer is a sign of life, so a peer
// sending a message too large to finish within Answer isn't taken for gone.
func Accept(w http.ResponseWriter, r *http.Request, opts *websocket.AcceptOptions, limits Limits) (*websocket.Conn, error) {
	taken := &hijacker{ResponseWriter: w, stall: limits.Stall}

	ws, err := websocket.Accept(taken, r, opts)
	if err != nil {
		return nil, err
	}

	go taken.conn.keepalive(ws, limits)

	return ws, nil
}

// hijacker hands the WebSocket library the connection it takes over wrapped
// in a watched one, for reads and writes alike.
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

// watched is a connection that knows when it last heard from its peer, and
// closes itself when a write stalls.
type watched struct {
	net.Conn

	// start is what heard counts from. Its monotonic reading keeps a change
	// of the wall clock from looking like silence.
	start time.Time
	heard atomic.Int64

	// stalled closes the connection once a write has gone limit without
	// moving a byte. The WebSocket library writes from one goroutine at a
	// time.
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

// keepalive pings the peer once it has been quiet for long enough, and
// drops the connection when nothing has come back in time. It returns when
// the connection closes. A ping waits for the frame being written, so a
// message written as one large frame can delay it past Answer: see Write.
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

		// Ping returns early when it can't send, and nothing heard by the
		// time the answer is due is what drops the peer.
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
