package ports

import (
	"cmp"
	"context"
	"net"
	"slices"
	"strconv"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/data"
	"github.com/interfaces-lab/nyte/server/internal/poll"
)

const (
	quickest  = 250 * time.Millisecond
	slowest   = 4 * time.Second
	dialLimit = 10 * time.Second
)

type Port struct {
	Port    int    `json:"port" jsonschema:"the TCP port"`
	Address string `json:"address" jsonschema:"the address the socket is bound to: 127.0.0.1 or ::1 for this machine alone, 0.0.0.0 or :: for every address"`
	PID     int    `json:"pid" jsonschema:"the process holding the socket"`
	Command string `json:"command,omitzero" jsonschema:"the process's command line, left out when it can't be read"`
}

type Listening struct {
	api.Object

	Ports    []Port `json:"ports"`
	Complete bool   `json:"complete" jsonschema:"every one of the owner's processes was read. Only then does a port missing from the list mean nothing listens on it"`
}

type forwardParams struct {
	api.Object

	Port uint16 `json:"port" jsonschema:"the port to connect to, from 1 to 65535"`
	Host string `json:"host,omitzero" jsonschema:"the host the server connects to, or localhost, the server's own machine, when left out"`
}

type Forward struct {
	api.Object

	Ticket  string    `json:"ticket" jsonschema:"redeem it once on /api/data"`
	Expires time.Time `json:"expires" jsonschema:"when the ticket can no longer be redeemed"`
}

type Ports struct {
	data     *data.Server
	watching *poll.Group[struct{}, Listening]
	forwards *forwards
}

func New(data *data.Server) *Ports {
	return &Ports{
		data:     data,
		forwards: &forwards{held: map[holder]*Forwarded{}, changed: make(chan struct{})},
		watching: poll.New(
			func(context.Context, struct{}) (Listening, error) { return look() },
			func(changed bool, last time.Duration) time.Duration {
				if changed {
					return quickest
				}
				return min(2*last, slowest)
			},
		),
	}
}

func (p *Ports) Methods() []api.Method {
	const listed = "Each port has the address it is bound to, the pid of a process that holds it and that process's command line; a socket two processes hold is listed for each. complete is false when some of the owner's processes couldn't be read: a port missing from such a list may still be open, so keep what you held for it."

	return []api.Method{
		api.Stream("ports.watch", "Follow the TCP ports the owner's processes on the server's machine listen on. The first event is the list as it is, and each later one replaces it whole, sent when it changes. The server looks every quarter second at first, and less often while nothing changes, up to every 4 seconds. "+listed+" Cancel the request to stop.", p.watch, api.Repeatable),
		api.Define("ports.forward", "Open a stream to a TCP port on the server's machine, or on host when the owner names one, for one connection. The answer is a ticket to redeem once on /api/data before it expires: open a WebSocket there with the subprotocol nyte.data.bytes.v1 and send a binary message of the byte 0x01 and the ticket's 16 bytes, decoded from URL-safe base64. The server connects to the port and answers 0x81, or refuses with 0x82 and a reason (1 ticket, 5 malformed, 7 subprotocol). Each later message is a frame. 0x04 carries up to 64 KiB of data. 0x03 carries a little-endian 64-bit count of the data bytes read so far. 0x05 alone says no more data follows, a TCP half-close. Send at most 2 MiB of data the other side hasn't counted as read, and count what you read every 512 KiB or so. Once both sides have sent 0x05 and read everything, close with 1000. Any other close resets the connection; 4012 says why, as when the server couldn't connect to the port. ports.forwards lists the forward from the first ticket this connection asks for a host and port until the connection closes.", p.forward, api.Repeatable),
		api.Stream("ports.forwards", "Follow the forwards clients hold to TCP ports through the server. A forward starts when a connection first asks ports.forward for a host and port, and ends when that connection closes. Each one has the port and host the server connects to, the name of the paired device that asked, and how many connections it carries now. The first event is the list as it is, and each later one replaces it whole, sent when a forward starts or ends or its connections change. Cancel the request to stop.", p.watchForwards, api.Repeatable),
		api.Define("ports.check", "Say whether the server can connect to a TCP port on its own machine, or on host when the owner names one. The server connects, sends nothing and closes at once. open is false when it couldn't connect within 3 seconds. Ask before showing a page from the port, to tell a port nothing listens on from a page that fails to load.", p.check, api.Repeatable),
	}
}

func (p *Ports) watch(ctx context.Context, _ api.Owner, _ api.None, emit func(Listening) error) (api.None, error) {
	return api.None{}, p.watching.Watch(ctx, struct{}{}, emit)
}

func look() (Listening, error) {
	found, err := scan()
	if err != nil {
		return Listening{}, err
	}
	slices.SortFunc(found.Ports, func(a, b Port) int {
		return cmp.Or(cmp.Compare(a.Port, b.Port), cmp.Compare(a.Address, b.Address), cmp.Compare(a.PID, b.PID))
	})
	found.Ports = slices.Compact(found.Ports)
	return found, nil
}

func (p *Ports) forward(ctx context.Context, owner api.Owner, params forwardParams) (Forward, error) {
	if params.Port == 0 {
		return Forward{}, &api.Error{Code: api.CodeBadRequest, Message: "ports.forward: give a port from 1 to 65535"}
	}
	held := holder{connection: api.Connection(ctx), host: cmp.Or(params.Host, "localhost"), port: int(params.Port)}
	p.forwards.hold(held, owner.Device)

	target := net.JoinHostPort(held.host, strconv.Itoa(held.port))
	ticket, expires := p.data.Issue(held.connection, func(ctx context.Context, stream *data.Stream) {
		conn, err := (&net.Dialer{Timeout: dialLimit}).DialContext(ctx, "tcp", target)
		if err != nil {
			stream.Reset(err.Error())
			return
		}
		tcpConn, ok := conn.(*net.TCPConn)
		if !ok {
			_ = conn.Close()
			stream.Reset("dialed non-TCP connection")
			return
		}
		p.forwards.carry(held, 1)
		defer p.forwards.carry(held, -1)
		_ = Relay(tcpConn, stream)
	})
	return Forward{Ticket: ticket.String(), Expires: expires}, nil
}
