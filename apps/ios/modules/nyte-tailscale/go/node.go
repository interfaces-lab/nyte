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
	server, state := n.server, n.status.State
	n.mu.Unlock()

	if server == nil {
		return nil, errNotStarted
	}

	if state != stateRunning {
		return nil, errNotRunning
	}

	return server.Dial(ctx, network, address)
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
