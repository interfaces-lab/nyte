// Package tailscale puts the server on the owner's tailnet, so devices paired
// with it reach it over HTTPS from anywhere. It runs an embedded Tailscale
// node that serves only the owner's paired devices, and it pairs a new device
// when the owner confirms the code both screens show.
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
	// A node that stops starts again after restartFrom, doubling up to
	// restartWithin while it keeps stopping.
	restartFrom   = time.Second
	restartWithin = time.Minute
)

var whoisWithin = 5 * time.Second

// State says how the server's tailnet node is doing.
type State string

const (
	// StateDisabled is a node the owner hasn't turned on.
	StateDisabled State = "disabled"
	// StateStarting is a node that is starting.
	StateStarting State = "starting"
	// StateNeedsLogin is a node that waits for the owner to sign in at
	// AuthURL.
	StateNeedsLogin State = "needs_login"
	// StateRunning is a node on the tailnet.
	StateRunning State = "running"
	// StateStopped is a node that failed, with Error saying why.
	StateStopped State = "stopped"
)

// JSONSchema returns the JSON Schema the API checks a State against.
func (State) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{StateDisabled, StateStarting, StateNeedsLogin, StateRunning, StateStopped}}
}

// HTTPS says whether the node can serve HTTPS with a certificate the tailnet
// issued.
type HTTPS string

const (
	// HTTPSPending is a node that doesn't know yet.
	HTTPSPending HTTPS = "pending"
	// HTTPSAvailable is a node that serves HTTPS.
	HTTPSAvailable HTTPS = "available"
	// HTTPSUnavailable is a node that can't, such as one that is off or on a
	// tailnet without HTTPS certificates.
	HTTPSUnavailable HTTPS = "unavailable"
)

// JSONSchema returns the JSON Schema the API checks an HTTPS against.
func (HTTPS) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{HTTPSPending, HTTPSAvailable, HTTPSUnavailable}}
}

// Options configures a Tailscale Node.
type Options struct {
	// Dir is the folder of the node's state and of the paired devices.
	Dir string

	// ControlURL is the tailnet's coordination server, Tailscale's when
	// empty.
	ControlURL string

	// ServerID is the server's ID, which a pairing link carries.
	ServerID string

	// Log receives what the node logs.
	Log *slog.Logger

	// Hostname is what the node asks the tailnet to call it until the owner
	// chooses: nyte when empty. Two servers that ask for one name get it
	// numbered in the order they joined, so each should ask for its own.
	Hostname string

	// Name answers with what the owner calls the server now, which a pairing
	// link carries.
	Name func() string
}

// Node is the server's tailnet node, and the service that pairs devices with
// it.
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
	client  *local.Client // the running node's, for renaming it in place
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

// New returns a node that keeps its state in opts.Dir. It is off until Serve
// starts it.
func New(opts Options) *Node {
	if opts.Log == nil {
		opts.Log = slog.New(slog.DiscardHandler)
	}
	opts.Hostname = cmp.Or(opts.Hostname, defaultName)
	settled := make(chan struct{})
	close(settled)
	return &Node{
		opts:    opts,
		pairs:   newPairs(opts.Dir),
		saved:   setting{Hostname: opts.Hostname},
		status:  Status{State: StateDisabled, Hostname: opts.Hostname, HTTPS: HTTPSUnavailable},
		woken:   make(chan struct{}),
		settled: settled,
	}
}

// Methods returns the API methods the service serves.
func (t *Node) Methods() []api.Method {
	return []api.Method{
		api.Define("server.tailscale.status", "Read the server's Tailscale device status once.", t.read, api.Repeatable),
		api.Stream("server.tailscale.watch", "Follow the server's Tailscale device status, emitting whenever it changes.", t.watch, api.Repeatable),
		api.Define("server.tailscale.enable", "Put the server on the owner's tailnet across restarts, asking the tailnet to call it hostname: the one it has when none is given, which starts as the machine's name, then nyte, then what tells this server from another on the machine. The tailnet may number a name another device has. With the server on the tailnet already, a new hostname renames its device in place: the connections open stay open, and server.watch tells them the new address. HTTPS requires MagicDNS and HTTPS certificates.", t.enable, api.Local),
		api.Define("server.tailscale.disable", "Take the server off the tailnet while keeping its signed-in device identity.", t.disable, api.Local),
		api.Define("server.tailscale.logout", "Take the server off the tailnet and sign its device out.", t.logout, api.Local),
		api.Define("server.pairing.open", "Let new devices ask to pair, and get the link to show them. Show qr, the link as a QR code: a row of 0s and 1s per line, 1 dark, drawn with a margin of four light modules; or copy link to the device. it holds a one-time token, so don't log it or save it. It also holds the server's tailnet address, its ID and its name as server.version reports it, which is what the device saves the server under until it connects and follows server.watch. A device can use the link to ask to pair until, five minutes after the call; confirming one closes it. Every call makes a new link, and the devices waiting on the last one are told it closed. The server has to be on the tailnet with its HTTPS address ready, or the call fails with conflict.", t.openPairing, api.Local),
		api.Stream("server.pairing.watch", "Follow pairing: the open window, with until and each device waiting on it, by its node key, the name it gave, its Tailscale login and the code it shows; and the devices paired, with when and how many connections each has open now. Each event is whole. Confirm a request only when its code is the one the device in the person's hand shows: anyone who saw the link can ask.", t.watchPairing, api.Local, api.Repeatable),
		api.Define("server.pairing.confirm", "Pair the device that asked, by its node key. It can reach the server from then on, as the owner. The window closes, and any other device waiting is told so. If no device with that key is waiting, the call fails with not_found; if the list of devices can't be saved, with conflict, and the device keeps waiting.", t.confirmPairing, api.Local),
		api.Define("server.pairing.reject", "Turn away the device that asked, by its node key. It is told so and can't ask again through this window, which stays open for another device. If no device with that key is waiting, the call fails with not_found.", t.rejectPairing, api.Local),
		api.Define("server.pairing.close", "Close the window: the link stops working and the devices waiting are told it closed. Paired devices stay paired. Calling it with no window open changes nothing.", t.closePairing, api.Local),
		api.Define("server.pairing.remove", "Unpair a device, by its node key. Its connections end, and it can't reach the server again unless it pairs again. If no device with that key is paired, the call fails with not_found.", t.removePairing, api.Local),
		api.Stream("server.pairing.request", "Ask to pair, from a device on the tailnet that isn't paired, with the token from a pairing link and the name the owner should see. The first event says waiting, with the code to show: the owner confirms only when theirs matches. The last says how it ended: paired, then connect again, rejected, or closed when the window closed or another device was paired. A token that isn't the open link's, or a device rejected through it, is denied. Cancel the request to give up.", t.requestPairing),
	}
}

// Serve loads the paired devices and the node's settings, and starts the node
// when the owner turned it on. The node serves handler to paired devices.
func (t *Node) Serve(ctx context.Context, handler http.Handler) error {
	t.mu.Lock()
	defer t.mu.Unlock()

	t.ctx, t.handler = ctx, handler
	var devices []PairedDevice
	if err := readJSONFile(t.pairs.path, &devices); err != nil {
		return err
	}
	t.pairs.mu.Lock()
	for _, device := range devices {
		device.Connected = 0
		t.pairs.devices[device.Key] = device
	}
	t.pairs.mu.Unlock()
	if err := readJSONFile(filepath.Join(t.opts.Dir, "setting.json"), &t.saved); err != nil {
		return err
	}

	t.saved.Hostname = cmp.Or(t.saved.Hostname, t.opts.Hostname)
	t.status.Hostname = t.saved.Hostname
	if t.saved.Enabled {
		t.start()
	}
	return nil
}

// Close stops the node and waits for its listeners to stop.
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

func (t *Node) enable(ctx context.Context, _ api.Owner, p enableParams) (Status, error) {
	t.mu.Lock()
	defer t.mu.Unlock()

	name := cmp.Or(p.Hostname, t.saved.Hostname)
	if t.stop != nil && name == t.saved.Hostname && t.status.State != StateStopped {
		return t.status, nil
	}

	// A node that restarts under a new name drops every device before one
	// could learn the address that name gets, so a running node is renamed
	// where it stands.
	if t.client != nil {
		if _, err := t.client.EditPrefs(ctx, &ipn.MaskedPrefs{Hostname: name, HostnameSet: true}); err != nil {
			return Status{}, fmt.Errorf("renaming the tailnet device: %w", err)
		}
		if err := t.save(setting{Enabled: true, Hostname: name}); err != nil {
			return Status{}, err
		}
		status := t.status
		status.Hostname = name
		t.show(status)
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

func readJSONFile(path string, dst any) error {
	saved, err := os.ReadFile(path) //nolint:gosec // The server's own files.
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	if err := json.Unmarshal(saved, dst); err != nil {
		return fmt.Errorf("%s: %w", path, err)
	}
	return nil
}

func writeJSONFile(path string, v any) error {
	encoded, err := json.Marshal(v)
	if err != nil {
		return err
	}
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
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

// Address reports the server's HTTPS address on the tailnet, empty until it
// has one, along with a channel that closes when the node's status changes.
func (t *Node) Address() (string, <-chan struct{}) {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.status.Address, t.woken
}

func (t *Node) halt() {
	t.pairs.closeWindow()
	if t.stop == nil {
		return
	}
	t.stop()
	t.stop, t.client = nil, nil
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
	for wait := restartFrom; ; wait = min(2*wait, restartWithin) {
		err := t.follow(ctx, &tsnet.Server{
			Dir:        filepath.Join(t.opts.Dir, "node"),
			Hostname:   name,
			ControlURL: t.opts.ControlURL,
			Logf:       func(string, ...any) {},
			UserLogf:   func(format string, args ...any) { t.opts.Log.Info(fmt.Sprintf(format, args...)) },
		})

		t.mu.Lock()
		if ctx.Err() != nil {
			t.mu.Unlock()
			return
		}
		t.client, t.secured = nil, false
		t.opts.Log.Error("the tailnet node stopped; it starts again", "error", err, "in", wait)
		t.show(Status{Enabled: true, State: StateStopped, Hostname: t.saved.Hostname, HTTPS: HTTPSUnavailable, Error: err.Error()})
		t.mu.Unlock()

		select {
		case <-time.After(wait):
		case <-ctx.Done():
			return
		}
		t.mu.Lock()
		if ctx.Err() == nil {
			t.show(Status{Enabled: true, State: StateStarting, Hostname: t.saved.Hostname, HTTPS: HTTPSPending})
		}
		t.mu.Unlock()
	}
}

// follow runs node until it fails, or until its HTTPS server does.
func (t *Node) follow(ctx context.Context, node *tsnet.Server) error {
	defer node.Close()
	ctx, fail := context.WithCancelCause(ctx)
	defer fail(nil)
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

	t.mu.Lock()
	if ctx.Err() == nil {
		t.client = client
	}
	t.mu.Unlock()

	admit := &gate{whois: client.WhoIs, next: t.handler, log: t.opts.Log, pairs: t.pairs}
	joined, leave := context.WithCancelCause(context.WithoutCancel(ctx))
	defer context.AfterFunc(ctx, func() { leave(errLeftTailnet) })()

	server := &http.Server{
		Handler:     admit,
		BaseContext: func(net.Listener) context.Context { return joined },
		ConnContext: func(connCtx context.Context, c net.Conn) context.Context {
			if c == nil || c.RemoteAddr() == nil {
				return connCtx
			}
			return context.WithValue(connCtx, whoisKey{}, admit.lookup(connCtx, c.RemoteAddr().String()))
		},
		// net/http also bounds the TLS handshake with this; a phone's first handshake over DERP or cellular can take longer than 5s.
		ReadHeaderTimeout: 30 * time.Second,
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
			return cmp.Or(context.Cause(ctx), err)
		}
		now, err := client.StatusWithoutPeers(ctx)
		if err != nil {
			return err
		}

		status := Status{Enabled: true, State: StateStarting, HTTPS: HTTPSPending}
		switch now.BackendState {
		case ipn.NeedsLogin.String():
			status.State, status.AuthURL = StateNeedsLogin, now.AuthURL
		case ipn.Running.String():
			if now.Self == nil {
				continue
			}
			host := strings.TrimSuffix(now.Self.DNSName, ".")
			before := admit.host.Swap(&host)
			switch {
			case !listening:
				listening = true
				serving.Go(func() { t.secure(ctx, node, client, server, fail) })
			case *before != host:
				// The first device to dial the new name would wait for its
				// certificate, so ask for it now.
				serving.Go(func() {
					within, cancel := context.WithTimeout(ctx, certWithin)
					defer cancel()
					if _, _, err := client.CertPair(within, host); err != nil && ctx.Err() == nil {
						t.opts.Log.Info("no certificate for the server's new tailnet name yet", "name", host, "error", err)
					}
				})
			}
			status.State, status.DNSName = StateRunning, host
			status.LoginName = now.User[now.Self.UserID].LoginName
		}

		t.mu.Lock()
		status.Hostname = t.saved.Hostname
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

func (t *Node) secure(ctx context.Context, node *tsnet.Server, client *local.Client, server *http.Server, fail context.CancelCauseFunc) {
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
			if err := server.Serve(listener); err != nil && !errors.Is(err, http.ErrServerClosed) {
				fail(fmt.Errorf("the tailnet HTTPS server stopped: %w", err))
			}
			return
		}

		t.opts.Log.Info("no HTTPS on the tailnet yet", "error", err)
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

type callerKey struct{}

type whoisKey struct{}

type whoisResult struct {
	who *apitype.WhoIsResponse
	err error
}

func (g *gate) lookup(ctx context.Context, remoteAddr string) whoisResult {
	within, stopLooking := context.WithTimeout(ctx, whoisWithin)
	who, err := g.whois(within, remoteAddr)
	stopLooking()
	return whoisResult{who: who, err: err}
}

// Admit returns the caller the tailnet gate found for r, the owner on a
// paired device, and fails for a request the gate didn't let through.
func Admit(r *http.Request, _ uint64) (api.Caller, error) {
	caller, ok := r.Context().Value(callerKey{}).(api.Caller)
	if !ok {
		return nil, errors.New("no tailnet device identified")
	}
	return caller, nil
}

func (g *gate) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	g.open.Add(1)
	defer g.open.Done()

	looked, cached := r.Context().Value(whoisKey{}).(whoisResult)
	if !cached {
		looked = g.lookup(r.Context(), r.RemoteAddr)
	}
	who, err := looked.who, looked.err
	if err != nil {
		g.log.Warn("the tailnet couldn't say which device is calling", "address", r.RemoteAddr, "error", err)
	}
	if err != nil || who == nil || who.Node == nil {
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
	if origin := r.Header.Get("Origin"); origin != "" {
		u, err := url.Parse(origin)
		if err != nil || u.Scheme != "https" || u.User != nil || u.Path != "" || u.RawQuery != "" || u.Fragment != "" ||
			!strings.EqualFold(u.Hostname(), *expected) || u.Port() != "" && u.Port() != "443" {
			refuse(w, "The server refuses cross-origin requests from "+origin+".")
			return
		}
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
		if r.URL.Path == "/api/control" {
			defer g.pairs.present(device.Key)()
		}
		caller = api.Owner{Device: device}
	}
	g.next.ServeHTTP(w, r.WithContext(context.WithValue(ctx, callerKey{}, caller)))
}

func refuse(w http.ResponseWriter, reason string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusForbidden)
	_ = json.MarshalWrite(w, &api.Error{Code: api.CodeDenied, Message: reason})
}
