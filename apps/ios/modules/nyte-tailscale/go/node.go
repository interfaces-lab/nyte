package main

import (
	"context"
	"errors"
	"net"
	"os"
	"sync"
	"time"

	"tailscale.com/client/local"
	"tailscale.com/ipn"
	"tailscale.com/tsnet"
	"tailscale.com/types/logger"
)

var errNotStarted = errors.New("the tailnet node isn't started")

var errNotRunning = errors.New("the tailnet node isn't running")

// rewatchAfter are the waits before following the node again after its IPN
// bus fails. A bus that keeps failing through all of them stops the node with
// the error.
var rewatchAfter = []time.Duration{
	250 * time.Millisecond,
	500 * time.Millisecond,
	time.Second,
	2 * time.Second,
	4 * time.Second,
}

// steadyWatch is how long a watch runs before its failure counts as a new
// one rather than one more of a run.
const steadyWatch = 30 * time.Second

// options are what a node starts with. Dir holds its identity across
// launches. ControlURL is the coordination server, empty for Tailscale's.
type options struct {
	Dir        string
	Hostname   string
	ControlURL string
	Logf       logger.Logf
}

// node is this phone's one device on the tailnet, running or not. The app
// talks to it through start, stop, login, logout and watch, and its sockets
// reach the tailnet through dial.
type node struct {
	// lifecycle serializes start and stop, which wait on each other.
	lifecycle sync.Mutex

	mu      sync.Mutex
	server  *tsnet.Server
	client  *local.Client
	started options
	stop    context.CancelFunc
	stopped chan struct{}

	status     Status
	generation uint64
	woken      chan struct{}
}

func newNode() *node {
	return &node{status: Status{State: stateStopped}, generation: 1, woken: make(chan struct{})}
}

// start joins the tailnet with the identity kept in o.Dir, or asks for a
// login when there is none. It returns at once; watch follows the rest. A
// node that is already on stays as it is.
func (n *node) start(o options) error {
	n.lifecycle.Lock()
	defer n.lifecycle.Unlock()

	n.mu.Lock()
	defer n.mu.Unlock()

	if n.server != nil {
		return nil
	}

	if err := os.MkdirAll(o.Dir, 0o700); err != nil {
		return err
	}

	server := &tsnet.Server{
		Dir:        o.Dir,
		Hostname:   o.Hostname,
		ControlURL: o.ControlURL,
		Logf:       o.Logf,
		UserLogf:   o.Logf,
	}

	ctx, cancel := context.WithCancel(context.Background())
	stopped := make(chan struct{})
	n.server, n.client, n.stop, n.stopped, n.started = server, nil, cancel, stopped, o
	n.show(Status{State: stateStarting})

	go n.run(ctx, server, stopped)

	return nil
}

// halt takes the node off the tailnet. Its identity stays on disk, so the
// next start needs no login.
func (n *node) halt() {
	n.lifecycle.Lock()
	defer n.lifecycle.Unlock()

	n.mu.Lock()
	server, stop, stopped := n.server, n.stop, n.stopped
	n.server, n.client, n.stop, n.stopped = nil, nil, nil, nil
	n.mu.Unlock()

	if server != nil {
		stop()
		<-stopped
		_ = server.Close()
	}

	n.mu.Lock()
	n.show(Status{State: stateStopped})
	n.mu.Unlock()
}

// login asks the coordination server for a sign-in page. The status then
// says needsLogin with its authURL, or running once the person has signed in.
//
// A logout resets the node's preferences: it no longer wants to run, and it
// forgets its name and coordination server. login starts the backend again
// with them, as tsnet does the first time, and then asks.
func (n *node) login(ctx context.Context) error {
	client, err := n.local()
	if err != nil {
		return err
	}

	n.mu.Lock()
	started := n.started
	n.mu.Unlock()

	if err := client.Start(ctx, ipn.Options{UpdatePrefs: wanted(started)}); err != nil {
		return err
	}

	return client.StartLoginInteractive(ctx)
}

// wanted is the node's preferences as tsnet first sets them.
func wanted(o options) *ipn.Prefs {
	prefs := ipn.NewPrefs()
	prefs.Hostname = o.Hostname
	prefs.WantRunning = true

	if o.ControlURL != "" {
		prefs.ControlURL = o.ControlURL
	}

	return prefs
}

// logout signs the node out of the tailnet and forgets its identity. The
// node stays on, waiting for the next login.
func (n *node) logout(ctx context.Context) error {
	client, err := n.local()
	if err != nil {
		return err
	}

	return client.Logout(ctx)
}

// wake has a running node open its sockets again and look for the best
// path to its peers. iOS takes sockets away from a suspended app, so the
// app calls it on every return to the foreground.
//
// The rebind also closes each DERP connection whose local address is gone,
// and pings the rest, closing any that don't answer. Tailscale's only other
// way, break-derp-conns, closes healthy ones too, stalling every socket
// relayed through one while it reconnects.
func (n *node) wake(ctx context.Context) error {
	n.mu.Lock()
	client, state := n.client, n.status.State
	n.mu.Unlock()

	if client == nil || state != stateRunning {
		return nil
	}

	if err := client.DebugAction(ctx, "rebind"); err != nil {
		return err
	}

	return client.DebugAction(ctx, "restun")
}

// watch waits until the status is newer than generation after, or until
// within passes, and returns the status then with its generation.
func (n *node) watch(after uint64, within time.Duration) (uint64, Status) {
	timer := time.NewTimer(within)
	defer timer.Stop()

	for {
		n.mu.Lock()
		generation, status, woken := n.generation, n.status, n.woken
		n.mu.Unlock()

		if generation > after {
			return generation, status
		}

		select {
		case <-woken:
		case <-timer.C:
			return generation, status
		}
	}
}

// dial connects to an address on the tailnet, failing at once while the
// node isn't running, so a socket that can't get through says so instead
// of waiting.
func (n *node) dial(ctx context.Context, network, address string) (net.Conn, error) {
	n.mu.Lock()
	server, err := n.server, n.readiness()
	n.mu.Unlock()

	if err != nil {
		return nil, err
	}

	return server.Dial(ctx, network, address)
}

// ready says why the node can't carry a dial now, or nil when it can.
func (n *node) ready() error {
	n.mu.Lock()
	defer n.mu.Unlock()

	return n.readiness()
}

// readiness is ready for a caller that holds mu.
func (n *node) readiness() error {
	if n.server == nil {
		return errNotStarted
	}

	if n.status.State != stateRunning {
		return errNotRunning
	}

	return nil
}

func (n *node) local() (*local.Client, error) {
	n.mu.Lock()
	defer n.mu.Unlock()

	if n.client == nil {
		return nil, errNotStarted
	}

	return n.client, nil
}

// run is one node's life: it starts the node, follows what Tailscale says
// of it, and leaves when ctx ends. A node that fails is closed, so the next
// start makes a new one.
func (n *node) run(ctx context.Context, server *tsnet.Server, stopped chan<- struct{}) {
	defer close(stopped)

	err := n.follow(ctx, server)
	if ctx.Err() != nil {
		return
	}

	n.mu.Lock()
	current := n.server == server
	if current {
		n.server, n.client, n.stop, n.stopped = nil, nil, nil, nil
		n.show(Status{State: stateError, Error: err.Error()})
	}
	n.mu.Unlock()

	if current {
		_ = server.Close()
	}
}

func (n *node) follow(ctx context.Context, server *tsnet.Server) error {
	if err := server.Start(); err != nil {
		return err
	}

	client, err := server.LocalClient()
	if err != nil {
		return err
	}

	n.mu.Lock()
	if n.server == server {
		n.client = client
	}
	n.mu.Unlock()

	// A failed watch keeps the status it last showed while it starts again,
	// and a new watch reads the node's state afresh.
	failures := 0

	for {
		began := time.Now()
		err := n.watchBus(ctx, server, client)

		if ctx.Err() != nil {
			return ctx.Err()
		}

		if time.Since(began) >= steadyWatch {
			failures = 0
		}

		if failures == len(rewatchAfter) {
			return err
		}

		wait := time.NewTimer(rewatchAfter[failures])
		failures++

		select {
		case <-ctx.Done():
			wait.Stop()
			return ctx.Err()
		case <-wait.C:
		}
	}
}

// watchBus shows the node's status each time Tailscale says something about
// it, until the bus fails or ctx ends.
func (n *node) watchBus(ctx context.Context, server *tsnet.Server, client *local.Client) error {
	notices, err := client.WatchIPNBus(ctx, ipn.NotifyInitialState)
	if err != nil {
		return err
	}

	defer notices.Close()

	for {
		if _, err := notices.Next(); err != nil {
			return err
		}

		now, err := client.StatusWithoutPeers(ctx)
		if err != nil {
			return err
		}

		n.mu.Lock()
		if n.server == server {
			n.show(describe(now))
		}
		n.mu.Unlock()
	}
}

// show makes status the current one and wakes its watchers. The caller
// holds mu.
func (n *node) show(status Status) {
	if status == n.status {
		return
	}

	n.status = status
	n.generation++

	close(n.woken)
	n.woken = make(chan struct{})
}
