package main

import (
	"context"
	"net"
	"testing"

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
