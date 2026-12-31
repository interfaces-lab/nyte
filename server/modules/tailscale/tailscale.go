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
	"tailscale.com/util/dnsname"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/modules/tailscale/tailnet"
)

const (
	defaultName   = "nyte"
	certWithin    = time.Minute
	retryCert     = 30 * time.Second
	restartFrom   = time.Second
	restartWithin = time.Minute
)

var whoisWithin = 5 * time.Second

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
	Dir string

	Join tailnet.Join

	ControlURL string

	ServerID string

	Log *slog.Logger

	Hostname string

	Name func() string
}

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
	rename  func(ctx context.Context, hostname string) error
	secured bool
	settled <-chan struct{}
}

type setting struct {
	Enabled  bool   `json:"enabled"`
	Hostname string `json:"hostname"`
}

type Status struct {
	api.Object
	Enabled   bool   `json:"enabled" jsonschema:"the owner put the server on the tailnet, and it stays on across restarts"`
	State     State  `json:"state"`
	Hostname  string `json:"hostname" jsonschema:"the name the node asks the tailnet to call it"`
	DNSName   string `json:"dns_name,omitzero" jsonschema:"the node's full name on the tailnet, once it is running"`
	Address   string `json:"address,omitzero" jsonschema:"the server's HTTPS address on the tailnet, once it serves HTTPS"`
	LoginName string `json:"login_name,omitzero" jsonschema:"the Tailscale login the node is signed in as"`
	AuthURL   string `json:"auth_url,omitzero" jsonschema:"where the owner signs the node in, while state is needs_login"`
	HTTPS     HTTPS  `json:"https"`
	Error     string `json:"error,omitzero" jsonschema:"why the node stopped, can't serve HTTPS or couldn't sign out"`
}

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

func (t *Node) Methods() []api.Method {
	return []api.Method{
		api.Stream("server.tailscale.watch", "Follow the server's tailnet node: whether the owner turned it on, its state, the name it asks for, its name and HTTPS address on the tailnet, and why it stopped or can't serve HTTPS. The first event is the status as it is, and another comes whenever it changes. Cancel the request to stop.", t.watch, api.Repeatable),
		api.Define("server.tailscale.enable", "Put the server on the owner's tailnet across restarts. It asks the tailnet to call it after the server's name, as server.rename sets it: until then the machine's name, then nyte, then what tells this server from another on the machine. The tailnet may number a name another device has. HTTPS requires MagicDNS and HTTPS certificates.", t.enable, api.Local),
		api.Define("server.tailscale.disable", "Take the server off the tailnet while keeping its signed-in device identity.", t.disable, api.Local),
		api.Define("server.tailscale.logout", "Take the server off the tailnet and sign its device out.", t.logout, api.Local),
		api.Define("server.pairing.open", "Let new devices ask to pair, and get the link to show them. Show qr, the link as a QR code, or copy link to the device. qr is a row of 0s and 1s per line, 1 for dark: draw it with a margin of four light modules. The link holds a one-time token, so don't log it or save it. It also holds the server's tailnet address, its ID and its name as server.version reports it, which is what the device saves the server under until it connects and follows server.watch. A device can use the link to ask to pair until, five minutes after the call; confirming one closes it. Every call makes a new link, and the devices waiting on the last one are told it closed. The server has to be on the tailnet with its HTTPS address ready, or the call fails with conflict.", t.openPairing, api.Local),
		api.Stream("server.pairing.watch", "Follow pairing: the open window, with until and each device waiting on it, by its node key, the name it gave, its Tailscale login and the code it shows; and the devices paired, with when and how many connections each has open now. Each event is whole. Confirm a request only when its code is the one the device in the person's hand shows: anyone who saw the link can ask.", t.watchPairing, api.Local, api.Repeatable),
		api.Define("server.pairing.confirm", "Pair the device that asked, by its node key. It can reach the server from then on, as the owner. The window closes, and any other device waiting is told so. If no device with that key is waiting, the call fails with not_found. If the list of devices can't be saved, it fails with conflict, and the device keeps waiting.", t.confirmPairing, api.Local),
		api.Define("server.pairing.reject", "Turn away the device that asked, by its node key. It is told so and can't ask again through this window, which stays open for another device. If no device with that key is waiting, the call fails with not_found.", t.rejectPairing, api.Local),
		api.Define("server.pairing.close", "Close the window: the link stops working and the devices waiting are told it closed. Paired devices stay paired. Calling it with no window open changes nothing.", t.closePairing, api.Local),
		api.Define("server.pairing.remove", "Unpair a device, by its node key. Its connections end, and it can't reach the server again unless it pairs again. If no device with that key is paired, the call fails with not_found.", t.removePairing, api.Local),
		api.Stream("server.pairing.request", "Ask to pair, from a device on the tailnet that isn't paired, with the token from a pairing link and the name the owner should see. The first event says waiting, with the code to show: the owner confirms only when theirs matches. The last says how it ended: paired, then connect again, rejected, or closed when the window closed or another device was paired. A token that isn't the open link's, or a device rejected through it, is denied. Cancel the request to give up.", t.requestPairing),
	}
}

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

func (t *Node) Close() error {
	t.mu.Lock()
	t.halt()
	settled := t.settled
	t.mu.Unlock()

	<-settled
	return nil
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

func (t *Node) enable(context.Context, api.Owner, api.None) (Status, error) {
	t.mu.Lock()
	defer t.mu.Unlock()

	if t.stop != nil && t.status.State != StateStopped {
		return t.status, nil
	}

	t.halt()
	if err := t.save(setting{Enabled: true, Hostname: t.saved.Hostname}); err != nil {
		return Status{}, err
	}
	t.start()
	return t.status, nil
}

func (t *Node) Rename(ctx context.Context, name string) error {
	hostname := dnsname.SanitizeHostname(name)
	if hostname != "" && !strings.Contains(hostname, defaultName) {
		hostname = dnsname.SanitizeHostname(hostname[:min(len(hostname), 63-len("-"+defaultName))] + "-" + defaultName)
	}
	hostname = cmp.Or(hostname, t.opts.Hostname)

	t.mu.Lock()
	defer t.mu.Unlock()

	if hostname == t.saved.Hostname {
		return nil
	}
	renamed := setting{Enabled: t.saved.Enabled, Hostname: hostname}

	switch {
	case t.rename != nil:
		if err := t.rename(ctx, hostname); err != nil {
			return fmt.Errorf("renaming the tailnet device: %w", err)
		}
	case t.stop != nil:
		t.halt()
		if err := t.save(renamed); err != nil {
			return err
		}
		t.start()
		return nil
	}
	if err := t.save(renamed); err != nil {
		return err
	}
	status := t.status
	status.Hostname = hostname
	t.show(status)
	return nil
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
	go t.run(ctx, before, stopped)
}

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
	t.stop, t.rename = nil, nil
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

func (t *Node) run(ctx context.Context, before <-chan struct{}, stopped chan<- struct{}) {
	defer close(stopped)
	<-before
	if ctx.Err() != nil {
		return
	}

	for wait := restartFrom; ; wait = min(2*wait, restartWithin) {
		began := time.Now()
		err := follow(ctx, t)
		if time.Since(began) > restartWithin {
			wait = restartFrom
		}

		t.mu.Lock()
		if ctx.Err() != nil {
			t.mu.Unlock()
			return
		}
		t.rename, t.secured = nil, false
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

func follow(ctx context.Context, t *Node) error {
	ctx, fail := context.WithCancelCause(ctx)
	defer fail(nil)

	t.mu.Lock()
	hostname := t.saved.Hostname
	t.mu.Unlock()

	node, err := t.opts.Join(ctx, tailnet.Config{
		Dir:        filepath.Join(t.opts.Dir, "node"),
		Hostname:   hostname,
		ControlURL: t.opts.ControlURL,
		Log:        t.opts.Log,
	})
	if err != nil {
		return err
	}
	defer node.Close()

	t.mu.Lock()
	if ctx.Err() == nil {
		t.rename = node.Rename
	}
	t.mu.Unlock()

	admit := &gate{whois: node.WhoIs, next: t.handler, log: t.opts.Log, pairs: t.pairs}
	joined, leave := context.WithCancelCause(context.WithoutCancel(ctx))
	defer context.AfterFunc(ctx, func() { leave(errLeftTailnet) })()

	server := admit.server(joined)

	var serving sync.WaitGroup
	defer func() {
		leave(errLeftTailnet)
		_ = server.Close()
		serving.Wait()
		admit.open.Wait()
	}()

	listening := false
	for {
		now, err := node.Next(ctx)
		if err != nil {
			// Stop certificate requests and HTTPS retries before waiting for them.
			fail(err)
			return context.Cause(ctx)
		}

		status := Status{Enabled: true, State: StateStarting, HTTPS: HTTPSPending}
		switch now.State {
		case tailnet.NeedsLogin:
			status.State, status.AuthURL = StateNeedsLogin, now.AuthURL
		case tailnet.Running:
			host := now.DNSName
			before := admit.host.Swap(&host)
			switch {
			case !listening:
				listening = true
				serving.Go(func() { secure(ctx, t, node, server, fail) })
			case *before != host:
				// The first device to dial the new name would wait for its
				// certificate, so ask for it now.
				serving.Go(func() {
					within, cancel := context.WithTimeout(ctx, certWithin)
					defer cancel()
					if err := node.Certify(within, host); err != nil && ctx.Err() == nil {
						t.opts.Log.Info("no certificate for the server's new tailnet name yet", "name", host, "error", err)
					}
				})
			}
			status.State, status.DNSName, status.LoginName = StateRunning, host, now.LoginName
		}

		t.mu.Lock()
		status.Hostname = t.saved.Hostname
		if status.State == StateRunning {
			switch {
			case t.secured:
				status.HTTPS, status.Address = HTTPSAvailable, "https://"+status.DNSName
			case !now.MagicDNS:
				status.HTTPS = HTTPSUnavailable
				status.Error = "MagicDNS is off for this tailnet, so the server has no name to be reached at. Turn it on at https://login.tailscale.com/admin/dns."
			case !now.Certificates:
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

func secure(ctx context.Context, t *Node, node tailnet.Node, server *http.Server, fail context.CancelCauseFunc) {
	for {
		within, cancel := context.WithTimeout(ctx, certWithin)
		listener, domain, err := node.ListenHTTPS(within)
		cancel()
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
	whois func(ctx context.Context, address string) (*tailnet.Device, error)
	next  http.Handler
	log   *slog.Logger
	pairs *pairs
	host  atomic.Pointer[string]
	open  sync.WaitGroup
}

type callerKey struct{}

type connectionKey struct{}

// connection keeps which device is at its other end, once that is known.
type connection struct {
	mu     sync.Mutex
	device *tailnet.Device
}

func (g *gate) server(ctx context.Context) *http.Server {
	return &http.Server{
		Handler:     g,
		BaseContext: func(net.Listener) context.Context { return ctx },
		// WARNING: net/http accepts no other connection until this returns, so it can't ask who is calling.
		ConnContext: func(ctx context.Context, _ net.Conn) context.Context {
			return context.WithValue(ctx, connectionKey{}, new(connection))
		},
		// net/http also bounds the TLS handshake with this.
		ReadHeaderTimeout: 30 * time.Second,
		IdleTimeout:       2 * time.Minute,
	}
}

func (g *gate) lookup(r *http.Request) (*tailnet.Device, error) {
	from := r.Context().Value(connectionKey{}).(*connection)
	from.mu.Lock()
	defer from.mu.Unlock()
	if from.device != nil {
		return from.device, nil
	}

	within, stopLooking := context.WithTimeout(r.Context(), whoisWithin)
	defer stopLooking()
	device, err := g.whois(within, r.RemoteAddr)
	if err != nil {
		return nil, err
	}
	from.device = device
	return device, nil
}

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

	calling, err := g.lookup(r)
	if err != nil {
		g.log.Warn("the tailnet couldn't say which device is calling", "address", r.RemoteAddr, "error", err)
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

	device := new(api.Device(*calling))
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
