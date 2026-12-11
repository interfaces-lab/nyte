package tailscale

import (
	"context"
	"log/slog"
	"net"
	"net/http"
	"time"

	"tailscale.com/client/tailscale/apitype"
)

func init() { whoisWithin = time.Second }

// Gate constructs a tailnet gate handler for tests. When host is empty, the gate's host stays unset.
func Gate(whois func(context.Context, string) (*apitype.WhoIsResponse, error), host string, paired []string, next http.Handler) (http.Handler, func(context.Context, net.Conn) context.Context) {
	devices := newPairs("")
	for _, key := range paired {
		devices.devices[key] = PairedDevice{Key: key}
	}
	g := &gate{whois: whois, next: next, log: slog.New(slog.DiscardHandler), pairs: devices}
	if host != "" {
		g.host.Store(&host)
	}
	return g, g.identify
}
