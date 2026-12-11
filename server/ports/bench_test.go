package ports

import (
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
	"github.com/interfaces-lab/nyte/server/data"
)

func BenchmarkLook(b *testing.B) {
	if _, err := look(); err != nil {
		b.Fatal(err)
	}
	b.ReportAllocs()
	b.ResetTimer()
	for b.Loop() {
		if _, err := look(); err != nil {
			b.Fatal(err)
		}
	}
}

func BenchmarkRelay_1M(b *testing.B) {
	const size = 1 << 20
	payload := make([]byte, size)

	sockets, err := os.MkdirTemp("/tmp", "npb-") //nolint:usetesting // b.TempDir is too long for a Unix socket path.
	if err != nil {
		b.Fatal(err)
	}
	b.Cleanup(func() { _ = os.RemoveAll(sockets) })

	sockPath := filepath.Join(sockets, "s")
	unixListener, err := (&net.ListenConfig{}).Listen(b.Context(), "unix", sockPath)
	if err != nil {
		b.Fatal(err)
	}
	srv := data.New(context.Background(), data.TicketTTL)
	mux := http.NewServeMux()
	mux.Handle("GET "+data.Path, srv)
	httpSrv := &http.Server{Handler: mux, ReadHeaderTimeout: time.Second}
	served := make(chan error, 1)
	go func() { served <- httpSrv.Serve(unixListener) }()
	b.Cleanup(func() {
		srv.Close()
		if closeErr := errors.Join(httpSrv.Close(), <-served); !errors.Is(closeErr, http.ErrServerClosed) {
			b.Errorf("data server stopped with %v", closeErr)
		}
	})

	tcpListener, err := (&net.ListenConfig{}).Listen(b.Context(), "tcp", "127.0.0.1:0")
	if err != nil {
		b.Fatal(err)
	}
	b.Cleanup(func() { _ = tcpListener.Close() })
	go func() {
		for {
			c, err := tcpListener.Accept()
			if err != nil {
				return
			}
			go func() {
				defer func() { _ = c.Close() }()
				_, _ = io.Copy(io.Discard, c)
			}()
		}
	}()

	httpClient := connections.Client(sockPath)
	target := tcpListener.Addr().String()

	b.ReportAllocs()
	b.SetBytes(size)
	b.ResetTimer()
	for b.Loop() {
		ticket, _ := srv.Issue(context.Background(), func(ctx context.Context, s *data.Stream) {
			c, err := (&net.Dialer{Timeout: dialLimit}).DialContext(ctx, "tcp", target)
			if err != nil {
				s.Reset(err.Error())
				return
			}
			_ = Relay(c.(*net.TCPConn), s)
		})
		s, err := data.Dial(b.Context(), httpClient, "ws://nyte"+data.Path, ticket.String())
		if err != nil {
			b.Fatal(err)
		}
		if _, err := s.Write(payload); err != nil {
			b.Fatal(err)
		}
		if err := s.CloseWrite(); err != nil {
			b.Fatal(err)
		}
		if _, err := io.Copy(io.Discard, s); err != nil {
			b.Fatal(err)
		}
		if err := s.Close(); err != nil {
			b.Fatal(err)
		}
	}
}
