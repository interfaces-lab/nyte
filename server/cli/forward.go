package cli

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/netip"
	"os"
	"os/signal"
	"slices"
	"strconv"
	"strings"
	"sync"
	"syscall"

	"github.com/spf13/cobra"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/client"
	"github.com/interfaces-lab/nyte/server/connections"
	"github.com/interfaces-lab/nyte/server/data"
	"github.com/interfaces-lab/nyte/server/ports"
)

func forwardCommand(e *env) *cobra.Command {
	var localPort int

	cmd := &cobra.Command{
		Use:   "forward [<HOST>:]<PORT>",
		Short: "Reach a TCP port on the server's machine through a port on this one",
		Long: "nyte forward listens on 127.0.0.1 here, prints the address it listens on, and\n" +
			"carries each connection to that address to the port on the server's machine,\n" +
			"until you press Ctrl+C. Without a host the server connects to its own\n" +
			"localhost; with one, it connects to that host.",
		Args: func(cmd *cobra.Command, args []string) error {
			if len(args) == 1 {
				return nil
			}

			return usage(cmd.CommandPath()+" takes one port, or a host and a port", append(strings.Fields(cmd.CommandPath()), "--help")...)
		},
		Example: "  Reach the server's port 5173 through a free port here:\n    nyte forward 5173\n\n" +
			"  Listen on a port you choose here:\n    nyte forward 5173 --local-port 3000\n\n" +
			"  Reach a host the server's machine can reach:\n    nyte forward db.internal:5432",
		RunE: func(_ *cobra.Command, args []string) error { return e.forward(args[0], localPort) },
	}

	cmd.Flags().IntVar(&localPort, "local-port", 0, "the port to listen on here; a free one when left out")

	return cmd
}

// forwarding is the connections being carried, and whether a reset has been
// reported since one last got through.
type forwarding struct {
	control *client.Client
	paths   paths
	host    string
	port    int

	mu     sync.Mutex
	open   map[*net.TCPConn]bool
	warned bool
}

func (e *env) forward(target string, localPort int) error {
	host, portText := "", target

	if strings.Contains(target, ":") {
		var err error

		if host, portText, err = net.SplitHostPort(target); err != nil || host == "" {
			return usage(fmt.Sprintf("%q isn't a port or a host and a port, such as 5173 or db.internal:5432", target), "nyte", "forward", "--help")
		}
	}

	port, err := strconv.Atoi(portText)
	if err != nil || port < 1 || port > 65535 {
		return usage(fmt.Sprintf("%q isn't a port: a TCP port is from 1 to 65535", portText), "nyte", "forward", "--help")
	}

	if localPort < 0 || localPort > 65535 {
		return usage(fmt.Sprintf("--local-port is %d; a TCP port is from 1 to 65535, or 0 for a free one", localPort), "nyte", "forward", "--help")
	}

	// The server nyte reaches is on this machine, so its localhost is this
	// one, and the same port there is the listener itself: every connection
	// would come back to be forwarded again.
	if ip, _ := netip.ParseAddr(host); localPort == port && (host == "" || host == "localhost" || ip.IsLoopback()) {
		return usage(fmt.Sprintf("Can't listen on port %d too: the Nyte server is on this machine, so it would reach this listener", port), "nyte", "forward", "--help")
	}

	p, err := e.paths()
	if err != nil {
		return err
	}

	interrupted, release := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer release()

	ctx, stop := context.WithCancelCause(interrupted)
	defer stop(nil)

	control, err := client.Dial(ctx, p.owner)
	if err != nil {
		return unreachable(p, err)
	}

	defer func() { _ = control.Close() }()

	var listed ports.Listening

	if err = control.Call(ctx, "ports.list", nil, &listed); err != nil {
		return lostServer(p, "ports.list", err)
	}

	local := net.JoinHostPort("127.0.0.1", strconv.Itoa(localPort))

	listener, err := (&net.ListenConfig{}).Listen(ctx, "tcp", local)
	if errors.Is(err, syscall.EADDRINUSE) {
		return &failure{
			reason:   "conflict",
			exit:     exitFailed,
			headline: "Can't listen on " + local + ": another program here already does",
			next:     []step{{label: "Listen on a free port instead", argv: []string{"nyte", "forward", target}}},
		}
	}

	if err != nil {
		return &failure{reason: "platform", exit: exitFailed, headline: "Couldn't listen on " + local, rows: []row{{"Reason", printable(err.Error())}}}
	}

	address := listener.Addr().String()

	if _, err := fmt.Fprintln(e.stdout, address); err != nil {
		_ = listener.Close()

		return err
	}

	// What listens on the port can only be known for the server's own
	// machine, and a missing port only from a list that is complete.
	at := slices.IndexFunc(listed.Ports, func(found ports.Port) bool { return found.Port == port })

	switch {
	case host != "":
		e.done("Forwarding "+address+" to "+target+" from the Nyte server's machine", row{"Target", target})
	case at >= 0:
		e.done("Forwarding "+address+" to port "+portText+" on the Nyte server's machine",
			row{"Target", "localhost:" + portText}, row{"Process", strings.TrimSpace(strconv.Itoa(listed.Ports[at].PID) + " " + printable(listed.Ports[at].Command))})
	default:
		e.done("Forwarding "+address+" to port "+portText+" on the Nyte server's machine", row{"Target", "localhost:" + portText})
	}

	if host == "" && at < 0 && listed.Complete {
		_, _ = fmt.Fprintln(e.stderr)

		e.warn("Nothing on the Nyte server's machine listens on port "+portText+" yet",
			step{label: "See what does", argv: []string{"nyte", "api", "call", "ports.list"}})
	}

	_, _ = fmt.Fprintln(e.stderr)

	e.note("Ctrl+C stops forwarding.")

	// The watch runs until the server stops or the connection to it ends,
	// which is how a server that goes away ends the forwarding.
	go func() {
		err := control.Stream(ctx, "ports.watch", nil, nil, nil)
		if ctx.Err() == nil {
			stop(lostServer(p, "ports.watch", err))
		}
	}()

	context.AfterFunc(ctx, func() { _ = listener.Close() })

	carried := &forwarding{control: control, paths: p, host: host, port: port, open: map[*net.TCPConn]bool{}}

	var connections sync.WaitGroup

	for {
		accepted, err := listener.Accept()
		if err != nil {
			break
		}

		conn := accepted.(*net.TCPConn)

		carried.mu.Lock()
		carried.open[conn] = true
		carried.mu.Unlock()

		connections.Go(func() {
			e.carry(ctx, stop, carried, conn)

			carried.mu.Lock()
			delete(carried.open, conn)
			carried.mu.Unlock()
		})
	}

	// The connections still open are reset, as a closed TCP listener's
	// would be.
	carried.mu.Lock()
	for conn := range carried.open {
		_ = conn.SetLinger(0)
		_ = conn.Close()
	}
	carried.mu.Unlock()

	connections.Wait()

	if failed, ok := errors.AsType[*failure](context.Cause(ctx)); ok {
		return failed
	}

	_, _ = fmt.Fprintln(e.stderr)

	e.note("Stopped forwarding.")

	return nil
}

// carry asks the server for a stream to the port and relays the connection
// over it. A server that can't be asked ends the forwarding.
func (e *env) carry(ctx context.Context, stop context.CancelCauseFunc, carried *forwarding, conn *net.TCPConn) {
	var forward ports.Forward

	target := struct {
		Port int    `json:"port"`
		Host string `json:"host,omitzero"`
	}{carried.port, carried.host}

	err := carried.control.Call(ctx, "ports.forward", target, &forward)

	var stream *data.Stream

	if err == nil {
		stream, err = data.Dial(ctx, connections.Client(carried.paths.owner), "ws://nyte"+data.Path, forward.Ticket)
	}

	if err != nil {
		_ = conn.SetLinger(0)
		_ = conn.Close()

		if ctx.Err() == nil {
			stop(lostServer(carried.paths, "ports.forward", err))
		}

		return
	}

	err = ports.Relay(conn, stream)
	reset, byServer := errors.AsType[*data.ResetError](err)

	carried.mu.Lock()
	defer carried.mu.Unlock()

	switch {
	case err == nil:
		carried.warned = false
	case byServer && ctx.Err() == nil && !carried.warned:
		carried.warned = true

		_, _ = fmt.Fprintln(e.stderr)

		e.warn("A connection was reset on the Nyte server's side",
			step{label: "See what listens on the server's machine", argv: []string{"nyte", "api", "call", "ports.list"}},
			row{"Server reported", printable(reset.Reason)})
	}
}

// lostServer explains a call to the server that ended without its answer. A
// refusal is the server's own, unless the call was canceled because the
// server is stopping; anything else is the connection to it ending.
func lostServer(p paths, method string, err error) *failure {
	if refused, ok := errors.AsType[*api.Error](err); ok && refused.Code != api.CodeCanceled {
		return refusal(method, refused)
	}

	return &failure{
		reason:   "server_unreachable",
		exit:     exitFailed,
		headline: "Lost the connection to the Nyte server",
		rows:     []row{{"Home", p.home}, {"Reason", printable(err.Error())}},
		next:     []step{{label: "Check it", argv: []string{"nyte", "server", "status"}}},
	}
}
