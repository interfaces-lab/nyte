package tailscale

import (
	"cmp"
	"context"
	"encoding/json/v2"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"net/url"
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
	defaultName = "nyte"
	certWithin  = time.Minute
	retryCert   = 30 * time.Second
)

var whoisWithin = 5 * time.Second

// State reports the lifecycle state of the embedded Tailscale node.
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

// HTTPS reports whether the tailnet node can serve TLS certificates.
type HTTPS string

const (
	HTTPSPending     HTTPS = "pending"
	HTTPSAvailable   HTTPS = "available"
	HTTPSUnavailable HTTPS = "unavailable"
)

func (HTTPS) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{HTTPSPending, HTTPSAvailable, HTTPSUnavailable}}
}

// Options configures a Tailscale Node.
type Options struct {
	Dir        string
	ControlURL string
	ServerID   string
	Log        *slog.Logger
}

// Node manages the optional owner-only HTTPS listener on the tailnet and device pairing.
type Node struct {
	opts    Options
	pairs   *pairs
	ctx     context.Context
	handler http.Handler

	mu      sync.Mutex
	saved   setting
	status  Status
	woken   chan struct{}
	stop    context.CancelFunc
	secured bool
	settled <-chan struct{}
}

type setting struct {
	Enabled  bool   `json:"enabled"`
	Hostname string `json:"hostname"`
}

// Status is the current status of the Tailscale device.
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

// New constructs a disabled Tailscale Node rooted at opts.Dir.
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

// Methods returns the tailscale and pairing RPC methods.
func (t *Node) Methods() []api.Method {
	return append([]api.Method{
		api.Define("server.tailscale.status", "Read the server's Tailscale device status once.", t.read, api.Repeatable),
		api.Stream("server.tailscale.watch", "Follow the server's Tailscale device status, emitting whenever it changes.", t.watch, api.Repeatable),
		api.Define("server.tailscale.enable", "Put the server on the owner's tailnet across restarts (hostname defaults to nyte). HTTPS requires MagicDNS and HTTPS certificates.", t.enable, api.Local),
		api.Define("server.tailscale.disable", "Take the server off the tailnet while keeping its signed-in device identity.", t.disable, api.Local),
		api.Define("server.tailscale.logout", "Take the server off the tailnet and sign its device out.", t.logout, api.Local),
	}, t.pairingMethods()...)
}

// Serve loads persisted pairing/settings state and starts the node if enabled.
func (t *Node) Serve(ctx context.Context, handler http.Handler) error {
	t.mu.Lock()
	defer t.mu.Unlock()

	t.ctx, t.handler = ctx, handler
	if err := t.pairs.load(); err != nil {
		return err
	}
	if err := readJSONFile(t.opts.Dir, "setting.json", &t.saved); err != nil {
		return err
	}

	t.saved.Hostname = cmp.Or(t.saved.Hostname, defaultName)
	t.status.Hostname = t.saved.Hostname
	if t.saved.Enabled {
		t.start()
	}
	return nil
}

// Close stops the Tailscale node and waits for all listener goroutines to exit.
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

func watchLoop[T any](ctx context.Context, emit func(T) error, snapshot func() (T, <-chan struct{})) (api.None, error) {
	for {
		val, woken := snapshot()
		if err := emit(val); err != nil {
			return api.None{}, err
		}
		select {
		case <-woken:
		case <-ctx.Done():
			return api.None{}, ctx.Err()
		}
	}
}

func (t *Node) watch(ctx context.Context, _ api.Owner, _ api.None, emit func(Status) error) (api.None, error) {
	return watchLoop(ctx, emit, func() (Status, <-chan struct{}) {
		t.mu.Lock()
		defer t.mu.Unlock()
		return t.status, t.woken
	})
}

func (t *Node) enable(_ context.Context, _ api.Owner, p enableParams) (Status, error) {
	t.mu.Lock()
	defer t.mu.Unlock()

	name := cmp.Or(p.Hostname, t.saved.Hostname)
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

func (t *Node) save(next setting) error {
	if err := writeJSONFile(filepath.Join(t.opts.Dir, "setting.json"), next); err != nil {
		return err
	}
	t.saved = next
	return nil
}

func readJSONFile(dir, name string, dst any) error {
	root, err := os.OpenRoot(dir)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	defer func() { _ = root.Close() }()

	saved, err := root.ReadFile(name)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	if err := json.Unmarshal(saved, dst); err != nil {
		return fmt.Errorf("%s: %w", filepath.Join(dir, name), err)
	}
	return nil
}

func writeJSONFile(path string, v any) error {
	encoded, err := json.Marshal(v)
	if err != nil {
		return err
	}
	dir := filepath.Dir(path)
	if mkdirErr := os.MkdirAll(dir, 0o700); mkdirErr != nil {
		return mkdirErr
	}
	tmp, err := os.CreateTemp(dir, "."+filepath.Base(path)+"-*")
	if err != nil {
		return err
	}
	_, err = tmp.Write(encoded)
	err = errors.Join(err, tmp.Close())
	if err == nil {
		err = os.Rename(tmp.Name(), path)
	}
	if err != nil {
		_ = os.Remove(tmp.Name())
		return err
	}
	return nil
}

func (t *Node) start() {
	ctx, stop := context.WithCancel(cmp.Or(t.ctx, context.Background()))
	before, stopped := t.settled, make(chan struct{})
	t.stop, t.settled, t.secured = stop, stopped, false
	t.show(Status{Enabled: true, State: StateStarting, Hostname: t.saved.Hostname, HTTPS: HTTPSPending})
	go t.run(ctx, t.saved.Hostname, before, stopped)
}

func (t *Node) halt() {
	t.pairs.closeWindow()
	if t.stop == nil {
		return
	}
	t.stop()
	t.stop = nil
	t.show(Status{State: StateDisabled, Hostname: t.saved.Hostname, HTTPS: HTTPSUnavailable})
}

func (t *Node) show(status Status) {
	if status == t.status {
		return
	}
	t.status = status
	close(t.woken)
	t.woken = make(chan struct{})
}

const errLeftTailnet api.ListenerClosedError = "the server left the tailnet"

var disableLogsOnce sync.Once

func (t *Node) run(ctx context.Context, name string, before <-chan struct{}, stopped chan<- struct{}) {
	defer close(stopped)
	<-before
	if ctx.Err() != nil {
		return
	}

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
	t.stop()
	t.stop = nil
	t.pairs.closeWindow()
	t.opts.Log.Error("the tailnet node stopped", "error", err)
	t.show(Status{Enabled: true, State: StateStopped, Hostname: name, HTTPS: HTTPSUnavailable, Error: err.Error()})
}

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
	joined, leave := context.WithCancelCause(context.WithoutCancel(ctx))
	defer context.AfterFunc(ctx, func() { leave(errLeftTailnet) })()

	server := &http.Server{
		Handler:           admit,
		BaseContext:       func(net.Listener) context.Context { return joined },
		ConnContext:       admit.identify,
		ReadHeaderTimeout: 5 * time.Second,
		IdleTimeout:       2 * time.Minute,
	}

	var serving sync.WaitGroup
	defer func() {
		leave(errLeftTailnet)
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
			if now.Self == nil {
				continue
			}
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

func (t *Node) secure(ctx context.Context, node *tsnet.Server, client *local.Client, server *http.Server, name string) {
	for {
		var (
			listener net.Listener
			domain   string
			err      error
		)
		if domains := node.CertDomains(); len(domains) == 0 {
			err = errors.New("tailnet provides no certificate domain")
		} else {
			domain = domains[0]
			within, cancel := context.WithTimeout(ctx, certWithin)
			_, _, err = client.CertPair(within, domain)
			cancel()
			if err == nil {
				listener, err = node.ListenTLS("tcp", ":443")
			}
		}
		if err == nil {
			t.mu.Lock()
			if ctx.Err() == nil {
				status := t.status
				status.HTTPS, status.Address, status.Error = HTTPSAvailable, "https://"+domain, ""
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

type gate struct {
	whois func(ctx context.Context, address string) (*apitype.WhoIsResponse, error)
	next  http.Handler
	log   *slog.Logger
	pairs *pairs
	host  atomic.Pointer[string]
	open  sync.WaitGroup
}

type peer struct {
	address string
	mu      sync.Mutex
	who     *apitype.WhoIsResponse
}

type peerKey struct{}

func (g *gate) identify(ctx context.Context, conn net.Conn) context.Context {
	return context.WithValue(ctx, peerKey{}, &peer{address: conn.RemoteAddr().String()})
}

func (g *gate) lookup(r *http.Request) (*apitype.WhoIsResponse, error) {
	p, ok := r.Context().Value(peerKey{}).(*peer)
	if !ok {
		return nil, errors.New("connection address missing")
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.who != nil {
		return p.who, nil
	}

	within, cancel := context.WithTimeout(r.Context(), whoisWithin)
	defer cancel()
	who, err := g.whois(within, p.address)
	if err != nil {
		return nil, err
	}
	p.who = who
	return who, nil
}

type callerKey struct{}

// Admit returns the fail-closed tailnet caller attached to r by the gate.
func Admit(r *http.Request, _ uint64) (api.Caller, error) {
	caller, ok := r.Context().Value(callerKey{}).(api.Caller)
	if !ok {
		return nil, errors.New("no tailnet device identified")
	}
	return caller, nil
}

func allowedOrigin(origin, host string) bool {
	if origin == "" {
		return true
	}
	u, err := url.Parse(origin)
	return err == nil && u.Scheme == "https" && u.User == nil && u.Path == "" && u.RawQuery == "" && u.Fragment == "" &&
		strings.EqualFold(u.Hostname(), host) && (u.Port() == "" || u.Port() == "443")
}

func (g *gate) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	g.open.Add(1)
	defer g.open.Done()

	who, err := g.lookup(r)
	if err != nil {
		g.log.Warn("the tailnet couldn't say which device is calling", "address", r.RemoteAddr, "error", err)
	}
	if who == nil || who.Node == nil {
		refuse(w, "The server can't tell which device on the tailnet is calling, so it refused the connection.")
		return
	}

	host, _, splitErr := net.SplitHostPort(r.Host)
	if splitErr != nil {
		host = r.Host
	}
	expected := g.host.Load()
	if expected == nil || *expected == "" || !strings.EqualFold(host, *expected) {
		refuse(w, "The server isn't called "+host+" on its tailnet.")
		return
	}
	if origin := r.Header.Get("Origin"); !allowedOrigin(origin, *expected) {
		refuse(w, "The server refuses cross-origin requests from "+origin+".")
		return
	}

	device := &api.Device{
		Key:  who.Node.Key.String(),
		Name: cmp.Or(who.Node.ComputedName, strings.TrimSuffix(who.Node.Name, ".")),
	}
	if who.UserProfile != nil && !who.Node.IsTagged() {
		device.Login = who.UserProfile.LoginName
	}

	ctx, cancel := context.WithCancelCause(r.Context())
	defer cancel(nil)

	var caller api.Caller = api.Stranger{Device: device}
	if untrack, ok := g.pairs.admit(device.Key, cancel); ok {
		defer untrack()
		caller = api.Owner{Device: device}
	}
	g.next.ServeHTTP(w, r.WithContext(context.WithValue(ctx, callerKey{}, caller)))
}

func refuse(w http.ResponseWriter, reason string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusForbidden)
	_ = json.MarshalWrite(w, &api.Error{Code: api.CodeDenied, Message: reason})
}
