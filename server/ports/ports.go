// Package ports lists the TCP ports the owner's processes listen on, and
// forwards connections to them over the data lane, so a client on another
// device can reach a server running on the Nyte server's machine.
package ports

import (
	"cmp"
	"context"
	"net"
	"slices"
	"strconv"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/data"
	"github.com/interfaces-lab/nyte/server/poll"
)

const (
	quickest  = 250 * time.Millisecond
	slowest   = 4 * time.Second
	dialLimit = 10 * time.Second
)

// Port describes a listening TCP socket owned by a local process.
type Port struct {
	Port    int    `json:"port" jsonschema:"the TCP port"`
	Address string `json:"address" jsonschema:"the address the socket is bound to: 127.0.0.1 or ::1 for this machine alone, 0.0.0.0 or :: for every address"`
	PID     int    `json:"pid" jsonschema:"the process holding the socket"`
	Command string `json:"command,omitzero" jsonschema:"the process's command line, left out when it can't be read"`
}

// Listening is the snapshot of listening TCP ports returned by ports.list and ports.watch.
type Listening struct {
	api.Object

	Ports    []Port `json:"ports"`
	Complete bool   `json:"complete" jsonschema:"every one of the owner's processes was read; only then does a port missing from the list mean nothing listens on it"`
}

type forwardParams struct {
	api.Object

	Port uint16 `json:"port" jsonschema:"the port to connect to, from 1 to 65535"`
	Host string `json:"host,omitzero" jsonschema:"the host the server connects to; localhost, the server's own machine, when left out"`
}

// Forward is the ticket returned by ports.forward to redeem on /api/data.
type Forward struct {
	api.Object

	Ticket  string    `json:"ticket" jsonschema:"redeem it once on /api/data"`
	Expires time.Time `json:"expires" jsonschema:"when the ticket can no longer be redeemed"`
}

// Ports lists, watches, and forwards listening TCP ports owned by the server's user.
type Ports struct {
	data     *data.Server
	watching *poll.Group[struct{}, Listening]
}

// New returns a Ports service that carries forwarded connections on data.
func New(data *data.Server) *Ports {
	return &Ports{
		data: data,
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

// Methods returns the API methods the service serves.
func (p *Ports) Methods() []api.Method {
	const listed = "Each port has the address it is bound to, the pid of a process that holds it and that process's command line; a socket two processes hold is listed for each. complete is false when some of the owner's processes couldn't be read: a port missing from such a list may still be open, so keep what you held for it."

	return []api.Method{
		api.Define("ports.list", "List the TCP ports the owner's processes on the server's machine listen on: the first event ports.watch would send, as a plain result. "+listed, p.list, api.Repeatable),
		api.Stream("ports.watch", "Follow the TCP ports the owner's processes on the server's machine listen on. The first event is the list as it is, and each later one replaces it whole, sent when it changes. The server looks every quarter second at first, and less often while nothing changes, up to every 4 seconds. "+listed+" Cancel the request to stop.", p.watch, api.Repeatable),
		api.Define("ports.forward", "Open a stream to a TCP port on the server's machine, or on host when the owner names one, for one connection. The answer is a ticket to redeem once on /api/data before it expires: open a WebSocket there with the subprotocol nyte.data.bytes.v1 and send a binary message of the byte 0x01 and the ticket's 16 bytes, decoded from URL-safe base64. The server connects to the port and answers 0x81, or refuses with 0x82 and a reason (1 ticket, 5 malformed, 7 subprotocol). Each later message is a frame: 0x04 and up to 64 KiB of data; 0x03 and a little-endian 64-bit count of the data bytes read so far; or 0x05 alone for no more data, a TCP half-close. Send at most 2 MiB of data the other side hasn't counted as read, and count what you read every 512 KiB or so. Once both sides have sent 0x05 and read everything, close with 1000. Any other close resets the connection; 4012 says why, as when the server couldn't connect to the port.", p.forward),
	}
}

func (p *Ports) list(context.Context, api.Owner, api.None) (Listening, error) {
	return look()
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

func (p *Ports) forward(ctx context.Context, _ api.Owner, params forwardParams) (Forward, error) {
	if params.Port == 0 {
		return Forward{}, &api.Error{Code: api.CodeBadRequest, Message: "ports.forward: give a port from 1 to 65535"}
	}
	target := net.JoinHostPort(cmp.Or(params.Host, "localhost"), strconv.Itoa(int(params.Port)))
	ticket, expires := p.data.Issue(api.Connection(ctx), func(ctx context.Context, stream *data.Stream) {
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
		_ = Relay(tcpConn, stream)
	})
	return Forward{Ticket: ticket.String(), Expires: expires}, nil
}
