package data_test

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"errors"
	"io"
	"math/rand/v2"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/coder/websocket"

	"github.com/interfaces-lab/nyte/server/connections"
	"github.com/interfaces-lab/nyte/server/data"
)

const (
	address = "ws://nyte" + data.Path
	within  = 10 * time.Second
)

func serve(tb testing.TB, ttl time.Duration) (*data.Server, *http.Client, context.CancelFunc) {
	tb.Helper()

	sockets, err := os.MkdirTemp("/tmp", "nd-") //nolint:usetesting // tb.TempDir is too long for a Unix socket path.
	if err != nil {
		tb.Fatal(err)
	}
	tb.Cleanup(func() { _ = os.RemoveAll(sockets) })

	path := filepath.Join(sockets, "s")
	listener, err := (&net.ListenConfig{}).Listen(tb.Context(), "unix", path)
	if err != nil {
		tb.Fatal(err)
	}

	server := data.New(context.Background(), ttl)
	mux := http.NewServeMux()
	mux.Handle("GET "+data.Path, server)

	listening, stopListening := context.WithCancel(context.Background())
	httpServer := &http.Server{
		Handler:           mux,
		ReadHeaderTimeout: time.Second,
		BaseContext:       func(net.Listener) context.Context { return listening },
	}
	served := make(chan error, 1)
	go func() { served <- httpServer.Serve(listener) }()

	tb.Cleanup(func() {
		stopListening()
		server.Close()
		if err := errors.Join(httpServer.Close(), <-served); !errors.Is(err, http.ErrServerClosed) {
			tb.Errorf("data server stopped with %v", err)
		}
	})
	return server, connections.Client(path), stopListening
}

func waitForReset(t *testing.T, server *data.Server) (data.Ticket, <-chan error) {
	t.Helper()
	ended := make(chan error, 1)
	ticket, _ := server.Issue(context.Background(), func(ctx context.Context, stream *data.Stream) {
		<-ctx.Done()
		_, err := stream.Write([]byte("x"))
		ended <- err
	})
	return ticket, ended
}

func TestATicketOpensOneStreamOnceAndOnlyBeforeItExpires(t *testing.T) {
	t.Parallel()

	t.Run("a second redeem", func(t *testing.T) {
		t.Parallel()

		server, client, _ := serve(t, data.TicketTTL)
		opened := make(chan struct{}, 2)

		ticket, expires := server.Issue(context.Background(), func(context.Context, *data.Stream) { opened <- struct{}{} })
		if until := time.Until(expires); until <= 0 || until > data.TicketTTL {
			t.Errorf("expires in %v, want within %v", until, data.TicketTTL)
		}

		first, err := data.Dial(t.Context(), client, address, ticket.String())
		if err != nil {
			t.Fatalf("first redeem failed: %v", err)
		}
		defer func() { _ = first.Close() }()

		if _, err := data.Dial(t.Context(), client, address, ticket.String()); !errors.Is(err, data.ErrRejectedTicket) {
			t.Errorf("second redeem = %v, want %v", err, data.ErrRejectedTicket)
		}

		<-opened
		if len(opened) != 0 {
			t.Error("ticket opened its stream twice")
		}
	})

	t.Run("an expired ticket", func(t *testing.T) {
		t.Parallel()

		server, client, _ := serve(t, time.Nanosecond)
		ticket, _ := server.Issue(context.Background(), func(context.Context, *data.Stream) { t.Error("expired ticket opened stream") })

		if _, err := data.Dial(t.Context(), client, address, ticket.String()); !errors.Is(err, data.ErrRejectedTicket) {
			t.Errorf("expired redeem = %v, want %v", err, data.ErrRejectedTicket)
		}
	})
}

func TestEachSideEndsItsWritingAndReadsOn(t *testing.T) {
	t.Parallel()

	server, client, _ := serve(t, data.TicketTTL)
	up, down := bytes.Repeat([]byte("up."), data.Window), bytes.Repeat([]byte("down"), data.Window)
	got := make(chan []byte, 1)

	ticket, _ := server.Issue(context.Background(), func(_ context.Context, stream *data.Stream) {
		read, err := io.ReadAll(stream)
		if err != nil {
			t.Errorf("server read: %v", err)
		}
		got <- read
		if _, err := stream.Write(down); err != nil {
			t.Errorf("server write: %v", err)
		}
		if err := stream.CloseWrite(); err != nil {
			t.Errorf("server CloseWrite: %v", err)
		}
	})

	stream, err := data.Dial(t.Context(), client, address, ticket.String())
	if err != nil {
		t.Fatal(err)
	}
	if _, err = stream.Write(up); err != nil {
		t.Fatal(err)
	}
	if err = stream.CloseWrite(); err != nil {
		t.Fatal(err)
	}

	back, err := io.ReadAll(stream)
	if err != nil {
		t.Fatalf("client read after CloseWrite: %v", err)
	}
	if !bytes.Equal(<-got, up) || !bytes.Equal(back, down) {
		t.Error("received bytes do not match sent bytes")
	}
	if err := stream.Close(); err != nil {
		t.Errorf("Close on finished stream: %v", err)
	}
}

func TestWriteAfterCloseWriteDoesNotBlockWhenWindowIsFull(t *testing.T) {
	t.Parallel()

	server, client, _ := serve(t, data.TicketTTL)
	release := make(chan struct{})
	defer close(release)

	ticket, _ := server.Issue(context.Background(), func(context.Context, *data.Stream) { <-release })
	stream, err := data.Dial(t.Context(), client, address, ticket.String())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { stream.Reset("test ended") })

	if _, err := stream.Write(make([]byte, data.Window)); err != nil {
		t.Fatal(err)
	}
	if err := stream.CloseWrite(); err != nil {
		t.Fatal(err)
	}

	wrote := make(chan error, 1)
	go func() {
		_, writeErr := stream.Write([]byte("late"))
		wrote <- writeErr
	}()

	select {
	case err := <-wrote:
		if err == nil {
			t.Error("Write after CloseWrite succeeded, want error")
		}
	case <-time.After(time.Second):
		t.Fatal("Write after CloseWrite deadlocked when window was full")
	}
}

func TestASideThatSendsPastTheWindowIsReset(t *testing.T) {
	t.Parallel()

	server, client, _ := serve(t, data.TicketTTL)
	ticket, reset := waitForReset(t, server)

	ws, _, err := websocket.Dial(t.Context(), address, &websocket.DialOptions{HTTPClient: client, Subprotocols: []string{data.Bytes}}) //nolint:bodyclose // The connection owns the response of an upgrade.
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = ws.CloseNow() }()

	if err := ws.Write(t.Context(), websocket.MessageBinary, append([]byte{0x01}, ticket[:]...)); err != nil {
		t.Fatal(err)
	}
	if _, welcome, err := ws.Read(t.Context()); err != nil || !bytes.Equal(welcome, []byte{0x81}) {
		t.Fatalf("handshake = %x, %v", welcome, err)
	}

	chunk := append([]byte{0x04}, make([]byte, data.MaxChunk)...)
	for range data.Window / data.MaxChunk {
		if err := ws.Write(t.Context(), websocket.MessageBinary, chunk); err != nil {
			t.Fatal(err)
		}
	}
	if err := ws.Write(t.Context(), websocket.MessageBinary, []byte{0x04, 'x'}); err != nil {
		t.Fatal(err)
	}

	if _, _, err := ws.Read(t.Context()); websocket.CloseStatus(err) != data.CloseReset {
		t.Errorf("past-window read = %v, want close %d", err, data.CloseReset)
	}
	if err, ok := errors.AsType[*data.ResetError](<-reset); !ok {
		t.Errorf("server stream ended with %v, want ResetError", err)
	}
}

type phone struct {
	net.Conn
	asleep atomic.Bool
}

func (p *phone) Read(b []byte) (int, error) {
	for {
		n, err := p.Conn.Read(b)
		if err != nil || !p.asleep.Load() {
			return n, err
		}
	}
}

func (p *phone) Write(b []byte) (int, error) {
	if p.asleep.Load() {
		return len(b), nil
	}
	return p.Conn.Write(b)
}

func expectReset(t *testing.T, ended <-chan error, label string) {
	t.Helper()
	select {
	case err := <-ended:
		if _, ok := errors.AsType[*data.ResetError](err); !ok {
			t.Errorf("%s = %v, want ResetError", label, err)
		}
	case <-time.After(within):
		t.Fatalf("%s: stream still open after %v", label, within)
	}
}

func TestASilentPeerResetsItsStream(t *testing.T) {
	t.Parallel()

	server, client, _ := serve(t, data.TicketTTL)
	ticket, ended := waitForReset(t, server)

	var end *phone
	through := client.Transport.(*http.Transport).Clone()
	dial := through.DialContext
	through.DialContext = func(ctx context.Context, network, addr string) (net.Conn, error) {
		conn, err := dial(ctx, network, addr)
		if err != nil {
			return nil, err
		}
		end = &phone{Conn: conn}
		return end, nil
	}

	stream, err := data.Dial(t.Context(), &http.Client{Transport: through}, address, ticket.String())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { stream.Reset("test ended") })

	end.asleep.Store(true)
	expectReset(t, ended, "silent peer")
}

func TestAStreamEndsWithItsListener(t *testing.T) {
	t.Parallel()

	server, client, stopListening := serve(t, data.TicketTTL)
	ticket, ended := waitForReset(t, server)

	stream, err := data.Dial(t.Context(), client, address, ticket.String())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { stream.Reset("test ended") })

	stopListening()
	expectReset(t, ended, "stopped listener")
}

func TestReadFromAndWriteToPreserveDataAcrossWindowAndHalfClose(t *testing.T) {
	t.Parallel()

	server, client, _ := serve(t, data.TicketTTL)
	// Prime and wrap the receive ring across multiple Window-sized transfers.
	payload := make([]byte, 3*data.Window+137)
	for i := range payload {
		payload[i] = byte(i*31 + 7)
	}

	ticket, _ := server.Issue(context.Background(), func(_ context.Context, stream *data.Stream) {
		var buf bytes.Buffer
		if _, err := stream.WriteTo(&buf); err != nil {
			t.Errorf("server WriteTo: %v", err)
			return
		}
		if _, err := stream.ReadFrom(bytes.NewReader(buf.Bytes())); err != nil {
			t.Errorf("server ReadFrom: %v", err)
			return
		}
		if err := stream.CloseWrite(); err != nil {
			t.Errorf("server CloseWrite: %v", err)
		}
	})

	stream, err := data.Dial(t.Context(), client, address, ticket.String())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := stream.ReadFrom(bytes.NewReader(payload)); err != nil {
		t.Fatal(err)
	}
	if err := stream.CloseWrite(); err != nil {
		t.Fatal(err)
	}

	var echoed bytes.Buffer
	if _, err := stream.WriteTo(&echoed); err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(echoed.Bytes(), payload) {
		t.Fatalf("echoed %d bytes, want %d matching bytes", echoed.Len(), len(payload))
	}
	if err := stream.Close(); err != nil {
		t.Errorf("Close: %v", err)
	}
}

// TestStreamRingWrapsUnderRandomChunks sends two streams' worth of bytes each
// way at once, in writes of 1 to 3 chunks, read back in reads of 1 to 3
// chunks and WriteTo calls cut short at random, with each side ending its
// writing while the other is still sending, and checks every byte arrives.
func TestStreamRingWrapsUnderRandomChunks(t *testing.T) {
	t.Parallel()

	seed := uint64(time.Now().UnixNano())
	t.Logf("seed %d", seed)
	server, client, _ := serve(t, data.TicketTTL)

	var wg sync.WaitGroup
	for i := range 2 {
		rng := rand.New(rand.NewPCG(seed, uint64(i)))
		up, down := randomBytes(rng), randomBytes(rng)
		serverRNG := rand.New(rand.NewPCG(rng.Uint64(), rng.Uint64()))
		clientRNG := rand.New(rand.NewPCG(rng.Uint64(), rng.Uint64()))

		heardUp := make(chan [sha256.Size]byte, 1)
		ticket, _ := server.Issue(context.Background(), func(_ context.Context, stream *data.Stream) {
			heardUp <- exchange(t, stream, down, serverRNG)
		})
		wg.Go(func() {
			stream, err := data.Dial(t.Context(), client, address, ticket.String())
			if err != nil {
				t.Error(err)
				return
			}
			if heard := exchange(t, stream, up, clientRNG); heard != sha256.Sum256(down) {
				t.Errorf("stream %d: the client read other bytes than the server sent", i)
			}
			if heard := <-heardUp; heard != sha256.Sum256(up) {
				t.Errorf("stream %d: the server read other bytes than the client sent", i)
			}
			if err := stream.Close(); err != nil {
				t.Errorf("stream %d: Close: %v", i, err)
			}
		})
	}
	wg.Wait()
}

func randomBytes(rng *rand.Rand) []byte {
	b := make([]byte, 2*data.Window+rng.IntN(2*data.Window))
	for i := range b {
		b[i] = byte(rng.Uint32())
	}
	return b
}

var errSpent = errors.New("the budget is spent")

// budget passes writes to w until left bytes have gone, then cuts them short.
type budget struct {
	w    io.Writer
	left int
}

func (b *budget) Write(p []byte) (int, error) {
	if len(p) <= b.left {
		b.left -= len(p)
		return b.w.Write(p)
	}
	n, _ := b.w.Write(p[:b.left])
	b.left = 0
	return n, errSpent
}

// exchange sends payload on stream in random writes and ends its writing,
// while reading what the other side sends in random reads, and answers with
// the hash of what it read.
func exchange(t *testing.T, stream *data.Stream, payload []byte, rng *rand.Rand) [sha256.Size]byte {
	t.Helper()
	type write struct {
		size     int
		readFrom bool
	}
	var writes []write
	for left := len(payload); left > 0; {
		n := min(left, 1+rng.IntN(3*data.MaxChunk))
		writes = append(writes, write{n, rng.IntN(2) == 0})
		left -= n
	}
	sent := make(chan error, 1)
	go func() {
		rest := payload
		for _, w := range writes {
			var err error
			if w.readFrom {
				_, err = stream.ReadFrom(bytes.NewReader(rest[:w.size]))
			} else {
				_, err = stream.Write(rest[:w.size])
			}
			if err != nil {
				sent <- err
				return
			}
			rest = rest[w.size:]
		}
		sent <- stream.CloseWrite()
	}()

	heard := sha256.New()
	for {
		if rng.IntN(2) == 0 {
			buf := make([]byte, 1+rng.IntN(3*data.MaxChunk))
			n, err := stream.Read(buf)
			heard.Write(buf[:n])
			if errors.Is(err, io.EOF) {
				break
			}
			if err != nil {
				t.Errorf("Read: %v", err)
				break
			}
			continue
		}
		_, err := stream.WriteTo(&budget{w: heard, left: 1 + rng.IntN(3*data.MaxChunk)})
		if err == nil {
			break
		}
		if !errors.Is(err, errSpent) {
			t.Errorf("WriteTo: %v", err)
			break
		}
	}
	if err := <-sent; err != nil {
		t.Errorf("sending: %v", err)
	}
	return [sha256.Size]byte(heard.Sum(nil))
}

// FuzzStreamReceive sends arbitrary messages to a stream that was handed a
// ticket, and holds what its reader sees to the protocol: only the bytes of
// well-formed DATA frames, in order, never more; a clean end only after END
// with nothing wrong; and a reset when a frame breaks the protocol first.
//
// The input is a list of messages, each a 2-byte little-endian length whose
// top bit sends it as text, then that many bytes.
func FuzzStreamReceive(f *testing.F) {
	server, client, _ := serve(f, data.TicketTTL)

	message := func(text bool, payload ...byte) []byte {
		length := uint16(len(payload))
		if text {
			length |= 1 << 15
		}
		return append(binary.LittleEndian.AppendUint16(nil, length), payload...)
	}
	const dataFrame, ackFrame, endFrame = 0x04, 0x03, 0x05
	for _, seed := range [][]byte{
		{},
		bytes.Join([][]byte{message(false, dataFrame, 'h', 'i'), message(false, endFrame)}, nil),
		bytes.Join([][]byte{message(false, dataFrame, 'a'), message(false, ackFrame, 0, 0, 0, 0, 0, 0, 0, 0), message(false, endFrame)}, nil),
		bytes.Join([][]byte{message(false, dataFrame, 'a'), message(false, ackFrame, 1, 0, 0, 0, 0, 0, 0, 0)}, nil),
		bytes.Join([][]byte{message(false, endFrame), message(false, dataFrame, 'x')}, nil),
		bytes.Join([][]byte{message(false, dataFrame), message(false)}, nil),
		bytes.Join([][]byte{message(true, dataFrame, 'x'), message(false, 0x99)}, nil),
	} {
		f.Add(seed)
	}

	f.Fuzz(func(t *testing.T, input []byte) {
		receiveFrames(t, server, client, input)
	})
}

func receiveFrames(t *testing.T, server *data.Server, client *http.Client, input []byte) {
	t.Helper()
	const dataFrame, ackFrame, endFrame = 0x04, 0x03, 0x05

	type sent struct {
		text    bool
		payload []byte
	}
	var messages []sent
	for len(input) >= 2 {
		length := binary.LittleEndian.Uint16(input)
		size := min(int(length&^(1<<15)), len(input)-2)
		messages = append(messages, sent{length&(1<<15) != 0, input[2 : 2+size]})
		input = input[2+size:]
	}

	var accepted []byte
	ended, broken := false, false
	for _, m := range messages {
		if m.text || len(m.payload) == 0 {
			broken = true
			break
		}
		body := m.payload[1:]
		switch m.payload[0] {
		case dataFrame:
			broken = ended || len(body) == 0 || len(body) > data.MaxChunk
			if !broken {
				accepted = append(accepted, body...)
			}
		case ackFrame:
			broken = len(body) != 8 || binary.LittleEndian.Uint64(body) != 0
		case endFrame:
			broken = ended || len(body) != 0
			ended = true
		default:
			broken = true
		}
		if broken {
			break
		}
	}
	if len(accepted) > data.Window {
		t.Skip("more than a window of data, so whether it fits depends on how fast the reader drains it")
	}

	type result struct {
		read []byte
		err  error
	}
	done := make(chan result, 1)
	ticket, _ := server.Issue(context.Background(), func(_ context.Context, stream *data.Stream) {
		var read bytes.Buffer
		_, err := stream.WriteTo(&read)
		done <- result{read.Bytes(), err}
	})

	ws, _, err := websocket.Dial(t.Context(), address, &websocket.DialOptions{ //nolint:bodyclose // The connection owns the response of an upgrade.
		HTTPClient:      client,
		Subprotocols:    []string{data.Bytes},
		CompressionMode: websocket.CompressionDisabled,
	})
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = ws.CloseNow() }()
	if err := ws.Write(t.Context(), websocket.MessageBinary, append([]byte{0x01}, ticket[:]...)); err != nil {
		t.Fatal(err)
	}
	if _, welcome, err := ws.Read(t.Context()); err != nil || !bytes.Equal(welcome, []byte{0x81}) {
		t.Fatalf("the handshake answered %x, %v", welcome, err)
	}
	for _, m := range messages {
		kind := websocket.MessageBinary
		if m.text {
			kind = websocket.MessageText
		}
		if ws.Write(t.Context(), kind, m.payload) != nil {
			break
		}
	}

	var got result
	if ended && !broken {
		got = <-done
		_ = ws.Close(websocket.StatusNormalClosure, "")
	} else {
		_ = ws.Close(websocket.StatusNormalClosure, "")
		got = <-done
	}

	if !bytes.HasPrefix(accepted, got.read) {
		t.Fatalf("the reader got %q, which the well-formed DATA frames %q don't start with", got.read, accepted)
	}
	_, reset := errors.AsType[*data.ResetError](got.err)
	switch {
	case ended && !broken && (got.err != nil || !bytes.Equal(got.read, accepted)):
		t.Fatalf("after a clean END the reader got %q, %v; want %q, nil", got.read, got.err, accepted)
	case !ended && !reset:
		t.Fatalf("a stream that broke or never ended read to %v, want a reset", got.err)
	}
}
