package tailscale

import (
	"context"
	"net"
	"net/http"
	"net/http/httptest"
	"testing"

	"tailscale.com/client/tailscale/apitype"
	"tailscale.com/ipn/ipnstate"
	"tailscale.com/tailcfg"
)

type benchWhoIs struct {
	res *apitype.WhoIsResponse
}

func (b benchWhoIs) WhoIs(context.Context, string) (*apitype.WhoIsResponse, error) {
	return b.res, nil
}

type dummyAddr struct{}

func (dummyAddr) Network() string { return "tcp" }
func (dummyAddr) String() string  { return "100.64.0.1:12345" }

type dummyConn struct{ net.Conn }

func (dummyConn) RemoteAddr() net.Addr { return dummyAddr{} }

func BenchmarkGateServeHTTP(b *testing.B) {
	who := &apitype.WhoIsResponse{
		Node: &tailcfg.Node{
			User:     42,
			StableID: "node-abc",
		},
		UserProfile: &tailcfg.UserProfile{
			ID:        42,
			LoginName: "alice@example.com",
		},
	}
	g := newGate(benchWhoIs{res: who}, false, http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	g.observe(&ipnstate.Status{Self: &ipnstate.PeerStatus{UserID: 42}})

	ctx := g.connContext(context.Background(), dummyConn{})
	req := httptest.NewRequestWithContext(ctx, http.MethodGet, "/api/control", nil)
	w := httptest.NewRecorder()

	b.ReportAllocs()
	for b.Loop() {
		g.ServeHTTP(w, req)
	}
}

func BenchmarkGateServeHTTPParallel(b *testing.B) {
	who := &apitype.WhoIsResponse{
		Node: &tailcfg.Node{
			User:     42,
			StableID: "node-abc",
		},
		UserProfile: &tailcfg.UserProfile{
			ID:        42,
			LoginName: "alice@example.com",
		},
	}
	g := newGate(benchWhoIs{res: who}, false, http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	g.observe(&ipnstate.Status{Self: &ipnstate.PeerStatus{UserID: 42}})
	ctx := g.connContext(context.Background(), dummyConn{})

	b.ReportAllocs()
	b.RunParallel(func(pb *testing.PB) {
		req := httptest.NewRequestWithContext(ctx, http.MethodGet, "/api/control", nil)
		w := httptest.NewRecorder()
		for pb.Next() {
			g.ServeHTTP(w, req)
		}
	})
}
