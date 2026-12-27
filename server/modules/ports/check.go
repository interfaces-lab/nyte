package ports

import (
	"cmp"
	"context"
	"net"
	"strconv"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
)

const checkLimit = 3 * time.Second

// Checked says whether the server could connect to a port.
type Checked struct {
	api.Object

	Open bool `json:"open" jsonschema:"the server connected to the port"`
}

func (p *Ports) check(ctx context.Context, _ api.Owner, params forwardParams) (Checked, error) {
	target := net.JoinHostPort(cmp.Or(params.Host, "localhost"), strconv.Itoa(int(params.Port)))
	conn, err := (&net.Dialer{Timeout: checkLimit}).DialContext(ctx, "tcp", target)
	if err != nil {
		return Checked{}, nil
	}
	_ = conn.Close()
	return Checked{Open: true}, nil
}
