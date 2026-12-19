package tailscale

import (
	"context"
	"log/slog"
	"net/http"
	"time"

	"tailscale.com/client/tailscale/apitype"
)

func init() { whoisWithin = time.Second }

// Gate returns the tailnet gate for a test. It asks whois which device is
// calling, treats the devices in paired as paired, and passes what it lets
// through to next. It admits only requests for host, and none when host is
// empty.
func Gate(whois func(context.Context, string) (*apitype.WhoIsResponse, error), host string, paired []string, next http.Handler) http.Handler {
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

// Pairings returns what server.pairing.watch would send for a [Gate], and a
// channel that closes when it next changes.
func Pairings(g http.Handler) (Pairing, <-chan struct{}) {
	p := g.(*gate).pairs
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.view(), p.woken
}
