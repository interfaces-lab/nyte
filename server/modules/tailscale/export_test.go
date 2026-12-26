package tailscale

import (
	"context"
	"log/slog"
	"net/http"
	"time"

	"github.com/interfaces-lab/nyte/server/modules/tailscale/tailnet"
)

func init() { whoisWithin = time.Second }

func Gate(whois func(context.Context, string) (*tailnet.Device, error), host string, paired []string, next http.Handler) http.Handler {
	devices := newPairs("")
	for _, key := range paired {
		devices.devices[key] = PairedDevice{Key: key}
	}
	g := &gate{whois: whois, next: next, log: slog.New(slog.DiscardHandler), pairs: devices}
	if host != "" {
		g.host.Store(&host)
	}
	return g
}

func Server(g http.Handler) *http.Server { return g.(*gate).server(context.Background()) }

func Pairings(g http.Handler) (Pairing, <-chan struct{}) {
	p := g.(*gate).pairs
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.view(), p.woken
}
