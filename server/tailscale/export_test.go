package tailscale

import (
	"context"
	"log/slog"
	"net"
	"net/http"
	"time"

	"tailscale.com/client/tailscale/apitype"
)

func init() {
	whoisWithin = time.Second
}

func Gate(whois func(context.Context, string) (*apitype.WhoIsResponse, error), host string, paired []string, next http.Handler) (http.Handler, func(context.Context, net.Conn) context.Context) {
	devices := newPairs("")
	for _, key := range paired {
		devices.devices[key] = PairedDevice{Key: key}
	}

	g := &gate{whois: whois, next: next, log: slog.New(slog.DiscardHandler), pairs: devices}
	g.host.Store(&host)

	return g, g.identify
}
