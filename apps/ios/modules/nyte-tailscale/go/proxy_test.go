package main

import (
	"context"
	"errors"
	"io"
	"net"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"tailscale.com/net/socks5"
	"tailscale.com/tsnet"
	"tailscale.com/types/logger"
)

func TestProxyEndpointCachesLiveListenerAndRecoversOnSuspect(t *testing.T) {
	t.Parallel()

	p := &proxy{
		dial: func(_ context.Context, _, _ string) (net.Conn, error) {
			return nil, net.ErrClosed
		},
		logf: logger.Discard,
	}

	first, err := p.endpoint()
	if err != nil {
		t.Fatalf("first endpoint: %v", err)
	}
	defer func() {
		p.mu.Lock()
		if p.listener != nil {
			_ = p.listener.Close()
		}
		p.mu.Unlock()
	}()

	second, err := p.endpoint()
	if err != nil {
		t.Fatalf("second endpoint: %v", err)
	}
	if first != second {
		t.Fatalf("cached endpoint changed: got %+v, want %+v", second, first)
	}

	// Marking suspect while the listener is still alive reuses the same port.
	p.markSuspect()
	afterWake, err := p.endpoint()
	if err != nil {
		t.Fatalf("endpoint after wake: %v", err)
	}
	if afterWake.Port != first.Port {
		t.Fatalf("live listener rebound unnecessarily: got port %d, want %d", afterWake.Port, first.Port)
	}

	// Simulate iOS revoking the listening socket while suspended.
	p.mu.Lock()
	dead := p.listener
	p.mu.Unlock()
	_ = dead.Close()
	p.markSuspect()

	rebound, err := p.endpoint()
	if err != nil {
		t.Fatalf("endpoint after close: %v", err)
	}
	if rebound.Port == first.Port {
		t.Fatalf("expected new port after listener closed, still got %d", rebound.Port)
	}
}

func BenchmarkProxyEndpointFastPath(b *testing.B) {
	p := &proxy{
		dial: func(_ context.Context, _, _ string) (net.Conn, error) {
			return nil, net.ErrClosed
		},
		logf: logger.Discard,
	}
	if _, err := p.endpoint(); err != nil {
		b.Fatalf("warmup endpoint: %v", err)
	}
	defer func() {
		p.mu.Lock()
		if p.listener != nil {
			_ = p.listener.Close()
		}
		p.mu.Unlock()
	}()

	b.ReportAllocs()
	b.ResetTimer()
	for b.Loop() {
		if _, err := p.endpoint(); err != nil {
			b.Fatal(err)
		}
	}
}

// hookedListener runs onAddr whenever its address is read. A probe reads it
// after endpoint has read whether the listener is suspect, so onAddr runs in
// the middle of the probe.
type hookedListener struct {
	net.Listener
	onAddr func()
}

func (l *hookedListener) Addr() net.Addr {
	l.onAddr()

	return l.Listener.Addr()
}

// greeter answers every connection the way a SOCKS5 server that takes a
// password does, and counts the connections.
func greeter(t *testing.T) (net.Listener, *atomic.Int32) {
	t.Helper()

	raw, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	t.Cleanup(func() { _ = raw.Close() })

	var accepted atomic.Int32

	go func() {
		for {
			conn, err := raw.Accept()
			if err != nil {
				return
			}
			accepted.Add(1)

			go func() {
				defer conn.Close()

				var hello [3]byte
				if _, err := io.ReadFull(conn, hello[:]); err == nil {
					_, _ = conn.Write([]byte{5, 2})
				}
			}()
		}
	}()

	return raw, &accepted
}

func TestMarkSuspectDuringProbeIsKept(t *testing.T) {
	t.Parallel()

	raw, accepted := greeter(t)
	addr := raw.Addr().(*net.TCPAddr)

	p := &proxy{
		dial: func(_ context.Context, _, _ string) (net.Conn, error) {
			return nil, net.ErrClosed
		},
		logf: logger.Discard,
	}

	var during sync.Once
	p.listener = &hookedListener{Listener: raw, onAddr: func() { during.Do(p.markSuspect) }}
	p.ep = endpoint{Host: addr.IP.String(), Port: addr.Port, Username: proxyUser, Password: "secret"}
	p.markSuspect()

	if _, err := p.endpoint(); err != nil {
		t.Fatalf("first endpoint: %v", err)
	}

	if _, err := p.endpoint(); err != nil {
		t.Fatalf("second endpoint: %v", err)
	}

	// The first call probes once. The markSuspect that landed during that
	// probe must make the second call probe again.
	deadline := time.Now().Add(time.Second)
	for accepted.Load() < 2 && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}

	if got := accepted.Load(); got != 2 {
		t.Fatalf("probes = %d, want 2: a markSuspect during a probe was lost", got)
	}
}

func TestAnswersNeedsSOCKS5(t *testing.T) {
	t.Parallel()

	// Each serves one accepted connection and then returns.
	impostors := map[string]func(net.Conn){
		"silent":         func(net.Conn) { time.Sleep(2 * time.Second) },
		"closes at once": func(net.Conn) {},
		"speaks HTTP": func(conn net.Conn) {
			var hello [3]byte
			_, _ = io.ReadFull(conn, hello[:])
			_, _ = conn.Write([]byte("HTTP/1.1 400 Bad Request\r\n\r\n"))
		},
		"wants no auth": func(conn net.Conn) {
			var hello [3]byte
			_, _ = io.ReadFull(conn, hello[:])
			_, _ = conn.Write([]byte{5, 0})
		},
	}

	for name, serve := range impostors {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			raw, err := net.Listen("tcp", "127.0.0.1:0")
			if err != nil {
				t.Fatalf("listen: %v", err)
			}
			defer raw.Close()

			go func() {
				conn, err := raw.Accept()
				if err != nil {
					return
				}
				defer conn.Close()
				serve(conn)
			}()

			if answers(raw.Addr()) {
				t.Fatalf("answers accepted a listener that doesn't speak SOCKS5")
			}
		})
	}

	t.Run("socks5", func(t *testing.T) {
		t.Parallel()

		raw, err := net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			t.Fatalf("listen: %v", err)
		}
		defer raw.Close()

		server := &socks5.Server{Logf: logger.Discard, Username: proxyUser, Password: "secret"}
		go func() { _ = server.Serve(raw) }()

		if !answers(raw.Addr()) {
			t.Fatalf("answers refused Tailscale's SOCKS5 server")
		}
	})
}

// TestEndpointRefusesWhileNodeIsNotRunning drives the app's own proxy and
// node, as NyteTailscaleProxy sees them.
func TestEndpointRefusesWhileNodeIsNotRunning(t *testing.T) {
	defer func() {
		phone.mu.Lock()
		phone.server, phone.status = nil, Status{State: stateStopped}
		phone.mu.Unlock()

		tunnel.mu.Lock()
		if tunnel.listener != nil {
			_ = tunnel.listener.Close()
		}
		tunnel.mu.Unlock()
	}()

	if _, err := tunnel.endpoint(); !errors.Is(err, errNotStarted) {
		t.Fatalf("stopped node: endpoint error = %v, want %v", err, errNotStarted)
	}

	phone.mu.Lock()
	phone.server, phone.status = &tsnet.Server{}, Status{State: stateStarting}
	phone.mu.Unlock()

	if _, err := tunnel.endpoint(); !errors.Is(err, errNotRunning) {
		t.Fatalf("starting node: endpoint error = %v, want %v", err, errNotRunning)
	}

	phone.mu.Lock()
	phone.status = Status{State: stateRunning, Name: "phone.example.ts.net"}
	phone.mu.Unlock()

	if _, err := tunnel.endpoint(); err != nil {
		t.Fatalf("running node: endpoint: %v", err)
	}
}
