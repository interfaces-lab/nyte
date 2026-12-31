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

var errNotInTime = errors.New("the tailnet node took too long to reconnect")

var rewatchAfter = []time.Duration{
	250 * time.Millisecond,
	500 * time.Millisecond,
	time.Second,
	2 * time.Second,
	4 * time.Second,
}

const steadyWatch = 30 * time.Second

const relaysStaleAfter = 15 * time.Second

// A WireGuard session lasts 180 seconds and is replaced after 120, so one that was in use
// can be over this long after the app was left.
const sessionOverAfter = 60 * time.Second

// Without a network the node doesn't get to run, and whoever waits for the wake has to go on.
const reconnectWithin = 2 * time.Second

var redialAfter = []time.Duration{0, 200 * time.Millisecond, 600 * time.Millisecond}

type options struct {
	Dir        string
	State      ipn.StateStore
	Hostname   string
	ControlURL string
	Logf       logger.Logf
}

type node struct {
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
		Store:      o.State,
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

// A logout resets the node's preferences: it no longer wants to run, and it
// forgets its name and coordination server.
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

func wanted(o options) *ipn.Prefs {
	prefs := ipn.NewPrefs()
	prefs.Hostname = o.Hostname
	prefs.WantRunning = true

	if o.ControlURL != "" {
		prefs.ControlURL = o.ControlURL
	}

	return prefs
}

func (n *node) logout(ctx context.Context) error {
	client, err := n.local()
	if err != nil {
		return err
	}

	return client.Logout(ctx)
}

func (n *node) wake(ctx context.Context, away time.Duration) error {
	n.mu.Lock()
	client, state := n.client, n.status.State
	n.mu.Unlock()

	if client == nil || state != stateRunning {
		return nil
	}

	if away >= sessionOverAfter {
		return n.reconnect(ctx, client)
	}

	return debug(ctx, client, repairs(away)...)
}

// A rebind pings each relay connection and, when no answer comes, closes whichever one the relay has by then.
// So a connection that is to go has to be gone before the rebind.
func repairs(away time.Duration) []string {
	if away >= relaysStaleAfter {
		return []string{"break-derp-conns", "rebind", "restun"}
	}

	return []string{"rebind", "restun"}
}

// The first packets after the app was suspended go out before anyone can wake the node, into connections iOS
// has closed. If the session with the Mac is over too, a handshake is lost that way, and WireGuard sends none
// for the next five seconds. Only a peer that starts over forgets that wait. Switching the node off and on
// starts all of them over, and keeps its login and what it knows of the tailnet.
func (n *node) reconnect(ctx context.Context, client *local.Client) error {
	if err := want(ctx, client, false); err != nil {
		return err
	}

	// The status follows the node a little later, and until it has, the node still passes for running.
	left := n.await(reconnectWithin, func(now Status) bool { return now.State != stateRunning })
	rebound := debug(ctx, client, "rebind")

	if err := want(ctx, client, true); err != nil {
		return err
	}

	running := n.await(reconnectWithin, func(now Status) bool { return now.State == stateRunning })

	return errors.Join(left, rebound, running)
}

func (n *node) await(within time.Duration, reached func(Status) bool) error {
	deadline := time.Now().Add(within)
	generation, status := n.watch(0, 0)

	for !reached(status) {
		left := time.Until(deadline)
		if left <= 0 {
			return errNotInTime
		}
		generation, status = n.watch(generation, left)
	}

	return nil
}

func want(ctx context.Context, client *local.Client, running bool) error {
	_, err := client.EditPrefs(ctx, &ipn.MaskedPrefs{
		Prefs:          ipn.Prefs{WantRunning: running},
		WantRunningSet: true,
	})

	return err
}

func debug(ctx context.Context, client *local.Client, actions ...string) error {
	for _, action := range actions {
		if err := client.DebugAction(ctx, action); err != nil {
			return err
		}
	}

	return nil
}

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

func (n *node) dial(ctx context.Context, network, address string) (net.Conn, error) {
	n.mu.Lock()
	server, err := n.server, n.readiness()
	n.mu.Unlock()

	if err != nil {
		return nil, err
	}

	return hedgedDial(ctx, redialAfter, func(ctx context.Context) (net.Conn, error) {
		return server.Dial(ctx, network, address)
	})
}

type dialed struct {
	conn net.Conn
	err  error
}

func hedgedDial(ctx context.Context, after []time.Duration, dial func(context.Context) (net.Conn, error)) (net.Conn, error) {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()

	results := make(chan dialed, len(after))
	for _, wait := range after {
		go func() { results <- dialAfter(ctx, wait, dial) }()
	}

	first := <-results
	go func() {
		for range len(after) - 1 {
			if late := <-results; late.err == nil {
				_ = late.conn.Close()
			}
		}
	}()

	return first.conn, first.err
}

func dialAfter(ctx context.Context, wait time.Duration, dial func(context.Context) (net.Conn, error)) dialed {
	timer := time.NewTimer(wait)
	defer timer.Stop()

	select {
	case <-ctx.Done():
		return dialed{err: ctx.Err()}
	case <-timer.C:
	}

	conn, err := dial(ctx)

	return dialed{conn, err}
}

func (n *node) ready() error {
	n.mu.Lock()
	defer n.mu.Unlock()

	return n.readiness()
}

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

func (n *node) show(status Status) {
	if status == n.status {
		return
	}

	n.status = status
	n.generation++

	close(n.woken)
	n.woken = make(chan struct{})
}
