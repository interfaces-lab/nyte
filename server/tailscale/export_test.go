package tailscale

import (
	"context"
	"log/slog"
	"net"
	"net/http"
	"time"

	"tailscale.com/client/tailscale/apitype"
)

// A test waits for a lookup that never answers to give up.
func init() {
	whoisWithin = time.Second
}

// Gate is the tailnet's gate in front of next, for a tailnet whose owner is
// the user numbered owner and whose server is called host. whois says who
// is at an address. It answers the gate and what to give an http.Server as
// its ConnContext.
func Gate(whois func(context.Context, string) (*apitype.WhoIsResponse, error), owner int64, host string, next http.Handler) (http.Handler, func(context.Context, net.Conn) context.Context) {
	g := &gate{whois: whois, next: next, log: slog.New(slog.DiscardHandler)}
	g.owner.Store(owner)
	g.host.Store(&host)

	return g, g.identify
}
