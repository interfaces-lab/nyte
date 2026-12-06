// Package tailscale puts the server on the owner's Tailscale network, so
// their other devices reach it by name from anywhere.
//
// The server joins the tailnet as a device of its own, with Tailscale's
// tsnet inside this process. Nothing listens on the machine's network: a
// connection arrives through WireGuard, from a device Tailscale has already
// identified. That identity is the whole of admission here. A device signed
// in as the same Tailscale user as the server's own node is the owner; any
// other is refused. There is no pairing code and no password. The device
// sends Tailscale no logs and no metrics about itself.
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

	Log *slog.Logger
}

// Node is the server's device on the owner's tailnet, running or not.
type Node struct {
	opts Options

	// lifecycle serializes Serve, enable, disable, logout and Close so halt
	// can release mu while waiting for the running node without racing another
	// transition.
	lifecycle sync.Mutex

	// ctx ends when the server stops, and handler is what a caller that
	// was let in is served. Both are set by Serve.
	ctx     context.Context
	handler http.Handler

	mu     sync.Mutex
	saved  setting
	status Status
	woken  chan struct{}

	// stop ends the running node, and stopped closes once it has ended.
	// secured says the running node has its certificate and serves HTTPS.
	stop    context.CancelFunc
	stopped chan struct{}
	secured bool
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

	return &Node{
		opts:   opts,
		saved:  setting{Hostname: defaultName},
		status: Status{State: StateDisabled, Hostname: defaultName, HTTPS: HTTPSUnavailable},
		woken:  make(chan struct{}),
	}
}

func (t *Node) Methods() []api.Method {
	return []api.Method{
		api.Define("server.tailscale.status", "Read the server's Tailscale device status once.", t.read),
		api.Stream("server.tailscale.watch", "Follow the server's Tailscale device status, emitting whenever it changes.", t.watch),
		api.Define("server.tailscale.enable", "Put the server on the owner's tailnet across restarts (hostname defaults to nyte). HTTPS requires MagicDNS and HTTPS certificates.", t.enable),
		api.Define("server.tailscale.disable", "Take the server off the tailnet while keeping its signed-in device identity.", t.disable),
		api.Define("server.tailscale.logout", "Take the server off the tailnet and sign its device out.", t.logout),
	}
}

func (t *Node) settingPath() string {
	return filepath.Join(t.opts.Dir, "setting.json")
}

// Serve gives the tailnet what to serve to a caller it lets in, and starts
// the node if the owner left it enabled. The node runs until ctx ends.
func (t *Node) Serve(ctx context.Context, handler http.Handler) error {
	t.lifecycle.Lock()
	defer t.lifecycle.Unlock()

	t.mu.Lock()
	defer t.mu.Unlock()

	t.ctx, t.handler = ctx, handler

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

// Close stops the node and waits for it.
func (t *Node) Close() error {
	t.lifecycle.Lock()
	defer t.lifecycle.Unlock()

	t.mu.Lock()
	defer t.mu.Unlock()

	t.halt()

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
	t.lifecycle.Lock()
	defer t.lifecycle.Unlock()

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
	t.lifecycle.Lock()
	defer t.lifecycle.Unlock()

	t.mu.Lock()
	defer t.mu.Unlock()

	t.halt()

	return t.status, t.save(setting{Hostname: t.saved.Hostname})
}

func (t *Node) logout(context.Context, api.Owner, api.None) (Status, error) {
	t.lifecycle.Lock()
	defer t.lifecycle.Unlock()

	t.mu.Lock()
	defer t.mu.Unlock()

	t.halt()

	if err := t.save(setting{Hostname: t.saved.Hostname}); err != nil {
		return Status{}, err
	}

	// The node's identity is its state, so signing out is forgetting it.
	return t.status, os.RemoveAll(filepath.Join(t.opts.Dir, "node"))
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

// start runs a node under the saved name. The caller holds lifecycle and mu.
func (t *Node) start() {
	parent := t.ctx
	if parent == nil {
		parent = context.Background()
	}

	ctx, stop := context.WithCancel(parent)
	t.stop, t.stopped, t.secured = stop, make(chan struct{}), false
	t.show(Status{Enabled: true, State: StateStarting, Hostname: t.saved.Hostname, HTTPS: HTTPSPending})

	go t.run(ctx, t.saved.Hostname, t.stopped)
}

// halt stops the running node, if there is one, and waits until it has closed
// its connections. The caller holds lifecycle and mu.
func (t *Node) halt() {
	if t.stop == nil {
		return
	}

	stop, stopped := t.stop, t.stopped
	t.stop, t.stopped = nil, nil

	stop()
	t.mu.Unlock()
	<-stopped
	t.mu.Lock()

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

var disableLogsOnce sync.Once

// run is one node's life: it joins the tailnet, follows what Tailscale
// says of it, serves once it is running, and leaves when ctx ends.
func (t *Node) run(ctx context.Context, name string, stopped chan<- struct{}) {
	defer close(stopped)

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
	if ctx.Err() != nil {
		return
	}

	t.opts.Log.Error("the tailnet node stopped", "error", err)

	t.mu.Lock()
	defer t.mu.Unlock()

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

	admit := &gate{client: client, next: t.handler}
	// The connections end with the node: ctx is every request's.
	server := &http.Server{
		Handler:           admit,
		BaseContext:       func(net.Listener) context.Context { return ctx },
		ConnContext:       admit.identify,
		ReadHeaderTimeout: 5 * time.Second,
	}

	var serving sync.WaitGroup

	// A connection closes itself when ctx ends, and its goodbye has to
	// reach the other device before the node leaves the tailnet.
	defer func() {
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
			admit.owner.Store(int64(now.Self.UserID))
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

		t.show(status)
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
			status := t.status
			status.HTTPS, status.Address, status.Error = HTTPSAvailable, "https://"+domains[0], ""
			t.secured = true
			t.show(status)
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

// gate lets in the owner's devices and nobody else. A tagged device has no
// user, so it is never the owner's.
type gate struct {
	client *local.Client
	next   http.Handler

	owner atomic.Int64
	host  atomic.Pointer[string]
	open  sync.WaitGroup
}

type callerKey struct{}

func (g *gate) identify(ctx context.Context, conn net.Conn) context.Context {
	who, err := g.client.WhoIs(ctx, conn.RemoteAddr().String())
	if err != nil {
		return ctx
	}

	return context.WithValue(ctx, callerKey{}, who)
}

func (g *gate) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	g.open.Add(1)
	defer g.open.Done()

	who, _ := r.Context().Value(callerKey{}).(*apitype.WhoIsResponse)

	host, _, err := net.SplitHostPort(r.Host)
	if err != nil {
		host = r.Host
	}

	switch {
	case who == nil:
		refuse(w, "The server can't tell which device on the tailnet is calling, so it refused the connection.")
	case who.Node.IsTagged():
		refuse(w, "Only devices signed in to Tailscale as this server's owner may connect; a tagged device isn't.")
	case int64(who.Node.User) != g.owner.Load():
		caller := "another user"
		if who.UserProfile != nil && who.UserProfile.LoginName != "" {
			caller = who.UserProfile.LoginName
		}

		refuse(w, "Only devices signed in to Tailscale as this server's owner may connect; "+caller+" isn't.")
	// A page on another site can point a name of its own at this address;
	// the browser then sends that name here.
	case host != *g.host.Load():
		refuse(w, "The server isn't called "+host+" on its tailnet.")
	default:
		g.next.ServeHTTP(w, r)
	}
}

func refuse(w http.ResponseWriter, reason string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusForbidden)

	_ = json.MarshalWrite(w, &api.Error{Code: api.CodeDenied, Message: reason})
}
