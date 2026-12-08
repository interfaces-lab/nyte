// Package tailscale puts the server on the owner's Tailscale network, so
// their other devices reach it by name from anywhere.
//
// The server joins the tailnet as a device of its own, with Tailscale's
// tsnet inside this process. Nothing listens on the machine's network: a
// connection arrives through WireGuard, from a device Tailscale has already
// identified by its node key. A device the owner paired is the owner; any
// other is a stranger, which may only ask to pair. Pairing shows a one-time
// link on the server's own machine, and the owner confirms the device that
// asks once both show the same code. The device sends Tailscale no logs and
// no metrics about itself.
package tailscale

import (
	"context"
	"encoding/json/v2"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/google/jsonschema-go/jsonschema"
	"tailscale.com/client/local"
	"tailscale.com/client/tailscale/apitype"
	"tailscale.com/envknob"
	"tailscale.com/ipn"
	"tailscale.com/tsnet"

	"github.com/interfaces-lab/nyte/server/api"
)

const (
	// defaultName is the device's name on the tailnet unless the owner
	// picks one: the server is then at nyte.<tailnet>.ts.net.
	defaultName = "nyte"

	// certWithin is how long a certificate may take to arrive. The first
	// one for a name is issued while the node waits.
	certWithin = time.Minute

	// retryCert is how long the node waits before it asks for a
	// certificate again, after the tailnet had none to give.
	retryCert = 30 * time.Second
)

// whoisWithin is how long the tailnet may take to say which device is at
// the other end of a connection.
var whoisWithin = 5 * time.Second

// State is the lifecycle state of the server's tailnet device.
type State string

const (
	StateDisabled   State = "disabled"
	StateStarting   State = "starting"
	StateNeedsLogin State = "needs_login"
	StateRunning    State = "running"
	StateStopped    State = "stopped"
)

func (State) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{StateDisabled, StateStarting, StateNeedsLogin, StateRunning, StateStopped}}
}

// HTTPS is whether the tailnet device has a certificate and serves HTTPS.
type HTTPS string

const (
	HTTPSPending     HTTPS = "pending"
	HTTPSAvailable   HTTPS = "available"
	HTTPSUnavailable HTTPS = "unavailable"
)

func (HTTPS) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{HTTPSPending, HTTPSAvailable, HTTPSUnavailable}}
}

type Options struct {
	// Dir is where the node keeps its identity and the server its setting.
	Dir string

	// ControlURL is the coordination server, for a tailnet that isn't
	// Tailscale's own, such as Headscale. Empty is Tailscale's.
	ControlURL string

	// ServerID is the server's ID, which a pairing link carries so the
	// device knows which server it paired with.
	ServerID string

	Log *slog.Logger
}

// Node is the server's device on the owner's tailnet, running or not.
type Node struct {
	opts  Options
	pairs *pairs

	// ctx ends when the server stops, and handler is what a caller that
	// was let in is served. Both are set by Serve.
	ctx     context.Context
	handler http.Handler

	mu     sync.Mutex
	saved  setting
	status Status
	woken  chan struct{}

	// stop ends the running node. secured says it has its certificate and
	// serves HTTPS.
	stop    context.CancelFunc
	secured bool

	// settled closes once the last node to start has ended and its state
	// was forgotten if it was signed out. The next node waits for it before
	// it joins, and Close waits for it. No method waits for it: the call may
	// have come through the node, whose connections end only once their
	// calls are answered.
	settled <-chan struct{}
}

// setting is what the owner chose, kept across restarts.
type setting struct {
	Enabled  bool   `json:"enabled"`
	Hostname string `json:"hostname"`
}

// Status is the server's device on the tailnet.
type Status struct {
	api.Object

	Enabled   bool   `json:"enabled"`
	State     State  `json:"state"`
	Hostname  string `json:"hostname"`
	DNSName   string `json:"dns_name,omitzero"`
	Address   string `json:"address,omitzero"`
	LoginName string `json:"login_name,omitzero"`
	AuthURL   string `json:"auth_url,omitzero"`
	HTTPS     HTTPS  `json:"https"`
	Error     string `json:"error,omitzero"`
}

type enableParams struct {
	api.Object

	Hostname string `json:"hostname,omitzero"`
}

func New(opts Options) *Node {
	if opts.Log == nil {
		opts.Log = slog.New(slog.DiscardHandler)
	}

	settled := make(chan struct{})
	close(settled)

	return &Node{
		opts:    opts,
		pairs:   newPairs(opts.Dir),
		saved:   setting{Hostname: defaultName},
		status:  Status{State: StateDisabled, Hostname: defaultName, HTTPS: HTTPSUnavailable},
		woken:   make(chan struct{}),
		settled: settled,
	}
}

func (t *Node) Methods() []api.Method {
	return append([]api.Method{
		api.Define("server.tailscale.status", "Read the server's Tailscale device status once.", t.read, api.Repeatable),
		api.Stream("server.tailscale.watch", "Follow the server's Tailscale device status, emitting whenever it changes.", t.watch, api.Repeatable),
		api.Define("server.tailscale.enable", "Put the server on the owner's tailnet across restarts (hostname defaults to nyte). HTTPS requires MagicDNS and HTTPS certificates.", t.enable, api.Local),
		api.Define("server.tailscale.disable", "Take the server off the tailnet while keeping its signed-in device identity.", t.disable, api.Local),
		api.Define("server.tailscale.logout", "Take the server off the tailnet and sign its device out.", t.logout, api.Local),
	}, t.pairingMethods()...)
}

func (t *Node) settingPath() string {
	return filepath.Join(t.opts.Dir, "setting.json")
}

// Serve gives the tailnet what to serve to a caller it lets in, and starts
// the node if the owner left it enabled. The node runs until ctx ends.
func (t *Node) Serve(ctx context.Context, handler http.Handler) error {
	t.mu.Lock()
	defer t.mu.Unlock()

	t.ctx, t.handler = ctx, handler

	if err := t.pairs.load(); err != nil {
		return err
	}

	saved, err := os.ReadFile(t.settingPath())
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}

	if err != nil {
		return err
	}

	if err := json.Unmarshal(saved, &t.saved); err != nil {
		return fmt.Errorf("%s: %w", t.settingPath(), err)
	}

	t.status.Hostname = t.saved.Hostname

	if t.saved.Enabled {
		t.start()
	}

	return nil
}

// Close stops the node and waits until it has left the tailnet.
func (t *Node) Close() error {
	t.mu.Lock()
	t.halt()
	settled := t.settled
	t.mu.Unlock()

	<-settled

	return nil
}

func (t *Node) read(context.Context, api.Owner, api.None) (Status, error) {
	t.mu.Lock()
	defer t.mu.Unlock()

	return t.status, nil
}

func (t *Node) watch(ctx context.Context, _ api.Owner, _ api.None, emit func(Status) error) (api.None, error) {
	for {
		t.mu.Lock()
		status, woken := t.status, t.woken
		t.mu.Unlock()

		if err := emit(status); err != nil {
			return api.None{}, err
		}

		select {
		case <-woken:
		case <-ctx.Done():
			return api.None{}, ctx.Err()
		}
	}
}

func (t *Node) enable(_ context.Context, _ api.Owner, p enableParams) (Status, error) {
	t.mu.Lock()
	defer t.mu.Unlock()

	name := p.Hostname
	if name == "" {
		name = t.saved.Hostname
	}

	if t.stop != nil && name == t.saved.Hostname {
		return t.status, nil
	}

	t.halt()

	if err := t.save(setting{Enabled: true, Hostname: name}); err != nil {
		return Status{}, err
	}

	t.start()

	return t.status, nil
}

func (t *Node) disable(context.Context, api.Owner, api.None) (Status, error) {
	t.mu.Lock()
	defer t.mu.Unlock()

	t.halt()

	return t.status, t.save(setting{Hostname: t.saved.Hostname})
}

func (t *Node) logout(context.Context, api.Owner, api.None) (Status, error) {
	t.mu.Lock()
	defer t.mu.Unlock()

	t.halt()

	if err := t.save(setting{Hostname: t.saved.Hostname}); err != nil {
		return Status{}, err
	}

	// The node's identity is its state, so signing out is forgetting it,
	// once the node has stopped using it and before another starts.
	halted, forgotten := t.settled, make(chan struct{})
	t.settled = forgotten

	go func() {
		defer close(forgotten)

		<-halted

		err := os.RemoveAll(filepath.Join(t.opts.Dir, "node"))
		if err == nil {
			return
		}

		t.opts.Log.Error("the tailnet device couldn't forget its identity", "error", err)

		t.mu.Lock()
		defer t.mu.Unlock()

		if t.stop == nil {
			status := t.status
			status.Error = "The server couldn't sign its device out: " + err.Error()
			t.show(status)
		}
	}()

	return t.status, nil
}

// save keeps the owner's setting. The caller holds mu.
func (t *Node) save(next setting) error {
	encoded, err := json.Marshal(next)
	if err != nil {
		return err
	}

	if err := os.MkdirAll(t.opts.Dir, 0o700); err != nil {
		return err
	}

	t.saved = next

	return os.WriteFile(t.settingPath(), encoded, 0o600)
}

// start runs a node under the saved name, once the node before it has
// ended. The caller holds mu.
func (t *Node) start() {
	parent := t.ctx
	if parent == nil {
		parent = context.Background()
	}

	ctx, stop := context.WithCancel(parent)
	before, stopped := t.settled, make(chan struct{})
	t.stop, t.settled, t.secured = stop, stopped, false
	t.show(Status{Enabled: true, State: StateStarting, Hostname: t.saved.Hostname, HTTPS: HTTPSPending})

	go t.run(ctx, t.saved.Hostname, before, stopped)
}

// halt tells the running node, if there is one, to close its connections
// and leave the tailnet, without waiting for it. The caller holds mu.
func (t *Node) halt() {
	if t.stop == nil {
		return
	}

	t.stop()
	t.stop = nil

	t.show(Status{State: StateDisabled, Hostname: t.saved.Hostname, HTTPS: HTTPSUnavailable})
}

// show makes a status the current one and wakes its watchers. The caller
// holds mu.
func (t *Node) show(status Status) {
	if status == t.status {
		return
	}

	t.status = status

	close(t.woken)
	t.woken = make(chan struct{})
}

// leftTailnet is why a call through the tailnet ends when the node leaves.
const leftTailnet api.ListenerClosed = "the server left the tailnet"

var disableLogsOnce sync.Once

// run is one node's life: it waits for the node before it to end, joins the
// tailnet, follows what Tailscale says of it, serves once it is running, and
// leaves when ctx ends. Once ctx has ended, the node no longer speaks for the
// device: the status is its successor's.
func (t *Node) run(ctx context.Context, name string, before <-chan struct{}, stopped chan<- struct{}) {
	defer close(stopped)

	// Two nodes can't share the identity in the folder.
	<-before

	if ctx.Err() != nil {
		return
	}

	// The device sends Tailscale no logs and no metrics about itself.
	disableLogsOnce.Do(envknob.SetNoLogsNoSupport)

	node := &tsnet.Server{
		Dir:        filepath.Join(t.opts.Dir, "node"),
		Hostname:   name,
		ControlURL: t.opts.ControlURL,
		Logf:       func(string, ...any) {},
		UserLogf:   func(format string, args ...any) { t.opts.Log.Info(fmt.Sprintf(format, args...)) },
	}

	defer node.Close()

	err := t.follow(ctx, node, name)

	t.mu.Lock()
	defer t.mu.Unlock()

	if ctx.Err() != nil {
		return
	}

	t.opts.Log.Error("the tailnet node stopped", "error", err)
	t.show(Status{Enabled: true, State: StateStopped, Hostname: name, HTTPS: HTTPSUnavailable, Error: err.Error()})
}

// follow starts the node and reads Tailscale's notices about it until ctx
// ends or one can't be read.
func (t *Node) follow(ctx context.Context, node *tsnet.Server, name string) error {
	if err := node.Start(); err != nil {
		return err
	}

	client, err := node.LocalClient()
	if err != nil {
		return err
	}

	notices, err := client.WatchIPNBus(ctx, ipn.NotifyInitialState)
	if err != nil {
		return err
	}

	defer notices.Close()

	admit := &gate{whois: client.WhoIs, next: t.handler, log: t.opts.Log, pairs: t.pairs}

	// The connections end with the node, and say the server left the
	// tailnet: it goes on serving its own sockets.
	joined, leave := context.WithCancelCause(context.WithoutCancel(ctx))
	context.AfterFunc(ctx, func() { leave(leftTailnet) })

	server := &http.Server{
		Handler:           admit,
		BaseContext:       func(net.Listener) context.Context { return joined },
		ConnContext:       admit.identify,
		ReadHeaderTimeout: 5 * time.Second,
		// A device keeps a connection for its next request only so long.
		IdleTimeout: 2 * time.Minute,
	}

	var serving sync.WaitGroup

	// A connection closes itself when ctx ends, and its goodbye has to
	// reach the other device before the node leaves the tailnet.
	defer func() {
		leave(leftTailnet)

		_ = server.Close()
		serving.Wait()
		admit.open.Wait()
	}()

	listening := false

	for {
		if _, err := notices.Next(); err != nil {
			return err
		}

		now, err := client.StatusWithoutPeers(ctx)
		if err != nil {
			return err
		}

		status := Status{Enabled: true, State: StateStarting, Hostname: name, HTTPS: HTTPSPending}

		switch now.BackendState {
		case ipn.NeedsLogin.String():
			status.State, status.AuthURL = StateNeedsLogin, now.AuthURL
		case ipn.Running.String():
			called := strings.TrimSuffix(now.Self.DNSName, ".")
			admit.host.Store(&called)

			if !listening {
				listening = true

				serving.Go(func() { t.secure(ctx, node, client, server, name) })
			}

			status.State, status.DNSName = StateRunning, called
			status.LoginName = now.User[now.Self.UserID].LoginName
		}

		t.mu.Lock()

		if status.State == StateRunning {
			switch {
			case t.secured:
				status.HTTPS, status.Address = HTTPSAvailable, "https://"+status.DNSName
			case now.CurrentTailnet == nil || !now.CurrentTailnet.MagicDNSEnabled:
				status.HTTPS = HTTPSUnavailable
				status.Error = "MagicDNS is off for this tailnet, so the server has no name to be reached at. Turn it on at https://login.tailscale.com/admin/dns."
			case len(now.CertDomains) == 0:
				status.HTTPS = HTTPSUnavailable
				status.Error = "HTTPS certificates are off for this tailnet, and the server is reached over HTTPS only. Turn them on at https://login.tailscale.com/admin/dns."
			}
		}

		if ctx.Err() == nil {
			t.show(status)
		}

		t.mu.Unlock()
	}
}

// secure serves HTTPS once the tailnet gives the node a certificate, which
// it does only with MagicDNS and HTTPS certificates turned on.
func (t *Node) secure(ctx context.Context, node *tsnet.Server, client *local.Client, server *http.Server, name string) {
	for {
		var (
			listener net.Listener
			err      error
		)

		domains := node.CertDomains()
		if len(domains) == 0 {
			err = errors.New("the tailnet gives this device no certificate")
		} else {
			within, cancel := context.WithTimeout(ctx, certWithin)
			_, _, err = client.CertPair(within, domains[0])
			cancel()

			if err == nil {
				listener, err = node.ListenTLS("tcp", ":443")
			}
		}

		if err == nil {
			t.mu.Lock()

			if ctx.Err() == nil {
				status := t.status
				status.HTTPS, status.Address, status.Error = HTTPSAvailable, "https://"+domains[0], ""
				t.secured = true
				t.show(status)
			}

			t.mu.Unlock()

			_ = server.Serve(listener)

			return
		}

		t.opts.Log.Info("no HTTPS on the tailnet yet", "name", name, "error", err)

		select {
		case <-time.After(retryCert):
		case <-ctx.Done():
			return
		}
	}
}

// gate lets in the devices the owner paired, as the owner, and every other
// device on the tailnet as a stranger, which may only ask to pair. A device
// is named by its node key, which the tailnet has already proved.
type gate struct {
	whois func(ctx context.Context, address string) (*apitype.WhoIsResponse, error)
	next  http.Handler
	log   *slog.Logger
	pairs *pairs

	host atomic.Pointer[string]
	open sync.WaitGroup
}

// peer is the device at the other end of one connection, which the tailnet
// is asked about once, by the connection's first request.
type peer struct {
	address string

	mu     sync.Mutex
	asked  bool
	who    *apitype.WhoIsResponse
	failed error
}

type peerKey struct{}

// identify notes where a connection comes from. It runs on the accept loop,
// so it doesn't wait on the tailnet: every new connection would wait too.
func (g *gate) identify(ctx context.Context, conn net.Conn) context.Context {
	return context.WithValue(ctx, peerKey{}, &peer{address: conn.RemoteAddr().String()})
}

// lookup asks the tailnet which device sent r, once per connection.
func (g *gate) lookup(r *http.Request) (*apitype.WhoIsResponse, error) {
	p, ok := r.Context().Value(peerKey{}).(*peer)
	if !ok {
		return nil, errors.New("the connection's address wasn't noted")
	}

	p.mu.Lock()
	defer p.mu.Unlock()

	if !p.asked {
		within, cancel := context.WithTimeout(r.Context(), whoisWithin)
		p.who, p.failed = g.whois(within, p.address)
		p.asked = true

		cancel()
	}

	return p.who, p.failed
}

type callerKey struct{}

// Admit lets in a request the tailnet's gate let through, as the caller the
// gate found: the owner on a paired device, or a stranger. It refuses one
// the gate didn't see.
func Admit(r *http.Request, _ uint64) (api.Caller, error) {
	caller, ok := r.Context().Value(callerKey{}).(api.Caller)
	if !ok {
		return nil, errors.New("no device on the tailnet was found to be calling")
	}

	return caller, nil
}

func (g *gate) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	g.open.Add(1)
	defer g.open.Done()

	who, err := g.lookup(r)
	if err != nil {
		g.log.Warn("the tailnet couldn't say which device is calling", "address", r.RemoteAddr, "error", err)

		who = nil
	}

	host, _, splitErr := net.SplitHostPort(r.Host)
	if splitErr != nil {
		host = r.Host
	}

	switch {
	case who == nil || who.Node == nil:
		refuse(w, "The server can't tell which device on the tailnet is calling, so it refused the connection.")
	// A page on another site can point a name of its own at this address;
	// the browser then sends that name here.
	case host != *g.host.Load():
		refuse(w, "The server isn't called "+host+" on its tailnet.")
	default:
		device := &api.Device{Key: who.Node.Key.String(), Name: who.Node.ComputedName}
		if device.Name == "" {
			device.Name = strings.TrimSuffix(who.Node.Name, ".")
		}

		if who.UserProfile != nil && !who.Node.IsTagged() {
			device.Login = who.UserProfile.LoginName
		}

		var caller api.Caller = api.Stranger{Device: device}
		if g.pairs.paired(device.Key) {
			caller = api.Owner{Device: device}
		}

		ctx, cancel := context.WithCancelCause(context.WithValue(r.Context(), callerKey{}, caller))
		defer cancel(nil)
		defer g.pairs.track(device.Key, cancel)()

		g.next.ServeHTTP(w, r.WithContext(ctx))
	}
}

func refuse(w http.ResponseWriter, reason string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusForbidden)

	_ = json.MarshalWrite(w, &api.Error{Code: api.CodeDenied, Message: reason})
}
