package data_test

import (
	"bytes"
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/connections"
	"github.com/interfaces-lab/nyte/server/internal/data"
)

// benchServe starts a data server on a Unix socket of its own and returns a
// client stream that handle serves.
func benchServe(b *testing.B, handle data.Handler) *data.Stream {
	b.Helper()

	sockets, err := os.MkdirTemp("/tmp", "ndb-") //nolint:usetesting // b.TempDir is too long for a Unix socket path.
	if err != nil {
		b.Fatal(err)
	}
	b.Cleanup(func() { _ = os.RemoveAll(sockets) })

	path := filepath.Join(sockets, "s")
	listener, err := (&net.ListenConfig{}).Listen(b.Context(), "unix", path)
	if err != nil {
		b.Fatal(err)
	}

	server := data.New(context.Background(), data.TicketTTL)
	mux := http.NewServeMux()
	mux.Handle("GET "+data.Path, server)
	httpServer := &http.Server{Handler: mux, ReadHeaderTimeout: time.Second}
	served := make(chan error, 1)
	go func() { served <- httpServer.Serve(listener) }()

	ticket, _ := server.Issue(context.Background(), handle)
	stream, err := data.Dial(b.Context(), connections.Client(path), address, ticket.String())
	if err != nil {
		b.Fatal(err)
	}

	b.Cleanup(func() {
		stream.Reset("bench ended")
		server.Close()
		if err := errors.Join(httpServer.Close(), <-served); !errors.Is(err, http.ErrServerClosed) {
			b.Errorf("data server stopped with %v", err)
		}
	})
	return stream
}

// readerOnly hides every method of its reader but Read, so io.Copy to a
// stream goes through the stream's ReadFrom instead of the reader's WriteTo.
type readerOnly struct{ io.Reader }

func BenchmarkStreamTransfer(b *testing.B) {
	const size = 1 << 20
	payload := make([]byte, size)

	b.Run("WriteRead_1M", func(b *testing.B) {
		stream := benchServe(b, func(_ context.Context, s *data.Stream) {
			buf := make([]byte, data.MaxChunk)
			var done [1]byte
			for {
				rem := size
				for rem > 0 {
					n, err := s.Read(buf[:min(len(buf), rem)])
					if err != nil {
						return
					}
					rem -= n
				}
				if _, err := s.Write(done[:]); err != nil {
					return
				}
			}
		})

		var ack [1]byte
		b.ReportAllocs()
		b.SetBytes(size)
		b.ResetTimer()
		for b.Loop() {
			if _, err := stream.Write(payload); err != nil {
				b.Fatal(err)
			}
			if _, err := io.ReadFull(stream, ack[:]); err != nil {
				b.Fatal(err)
			}
		}
	})

	b.Run("Copy_1M", func(b *testing.B) {
		stream := benchServe(b, func(_ context.Context, s *data.Stream) {
			var done [1]byte
			for {
				if _, err := io.CopyN(io.Discard, s, size); err != nil {
					return
				}
				if _, err := s.Write(done[:]); err != nil {
					return
				}
			}
		})

		var ack [1]byte
		var r bytes.Reader
		b.ReportAllocs()
		b.SetBytes(size)
		b.ResetTimer()
		for b.Loop() {
			r.Reset(payload)
			if _, err := io.Copy(stream, readerOnly{&r}); err != nil {
				b.Fatal(err)
			}
			if _, err := io.ReadFull(stream, ack[:]); err != nil {
				b.Fatal(err)
			}
		}
	})
}
