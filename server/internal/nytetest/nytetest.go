// Package nytetest boots the real Nyte server for a test and talks to it the
// way every client does: over its owner and engine sockets.
//
// [New] builds an isolated server per test, in a home of its own, and closes
// it when the test ends. Calls answer with a [Result] to assert on, and calls
// that stream answer with a [Stream] that waits on the server's own events:
//
//	func TestARenamedChatKeepsItsTitle(t *testing.T) {
//		t.Parallel()
//
//		app := nytetest.New(t)
//		chat := nytetest.NewID("chat")
//		app.Owner().Call("chats.create", nytetest.Params{"id": chat}).AssertOK()
//
//		app.Owner().Call("chats.update", nytetest.Params{"chat": chat, "title": "Plans"}).AssertOK()
//		app.Owner().Call("chats.read", nytetest.Params{"chat": chat}).JSON().Equals("chat.title", "Plans")
//	}
//
// The packages beside it fake the parties the server talks to: enginetest
// plays the engine that claims runs, and extensiontest registers an
// extension's tools and commands.
//
// The shape follows Laravel's Go testing packages (laraveltest, webtest,
// processtest and eventtest), MIT licensed, Copyright (c) Laravel Holdings Inc.
package nytetest

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"sync"
	"testing"
	"time"
	"uuid"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/app"
	"github.com/interfaces-lab/nyte/server/client"
	"github.com/interfaces-lab/nyte/server/connections"
)

// Patience is how long a wait on the server lasts before it fails the test.
const Patience = 30 * time.Second

// Params are a call's params.
type Params = map[string]any

// App is a running server and the connections the test holds to it.
type App struct {
	t        testing.TB
	home     string
	sockets  string
	registry *api.Registry
	routes   map[string]http.Handler
	server   *app.App
	clock    *Clock

	owner  *Client
	engine *Client

	mu      sync.Mutex
	stop    func()
	dialed  []*client.Client
	devices []func()
	// dialedDevices counts the device sockets ever opened, naming the next.
	dialedDevices int
	serving       *api.Registry
	stopped       bool
}

// New starts a server in a temporary home, listening on Unix sockets of its
// own, and connects an owner and an engine to it. Its log goes to tb.Output.
// The server stops, and every connection closes, when the test ends.
func New(tb testing.TB) *App {
	tb.Helper()

	return start(tb, nil, nil)
}

// NewRegistry starts a server that serves registry instead of the full app,
// on sockets of its own, as New does. The test owns the services behind
// registry, and [App.Server] returns nil. A nil registry starts the full app.
func NewRegistry(tb testing.TB, registry *api.Registry) *App {
	tb.Helper()

	return start(tb, registry, nil)
}

// NewRoutes is NewRegistry with HTTP routes on the owner's socket beside the
// API, the way the app serves /api/data. routes maps a pattern, as
// http.ServeMux takes it, to its handler.
func NewRoutes(tb testing.TB, registry *api.Registry, routes map[string]http.Handler) *App {
	tb.Helper()

	return start(tb, registry, routes)
}

func start(tb testing.TB, registry *api.Registry, routes map[string]http.Handler) *App {
	tb.Helper()

	sockets, err := os.MkdirTemp("/tmp", "nt-") //nolint:usetesting // tb.TempDir is too long for a Unix socket path.
	if err != nil {
		tb.Fatal(err)
	}

	tb.Cleanup(func() { _ = os.RemoveAll(sockets) })

	a := &App{t: tb, home: tb.TempDir(), sockets: sockets, registry: registry, routes: routes, clock: &Clock{t: tb, armed: make(chan struct{})}}
	a.owner = &Client{app: a, socket: filepath.Join(sockets, "o")}
	a.engine = &Client{app: a, socket: filepath.Join(sockets, "e")}
	if err := os.Mkdir(a.UserHome(), 0o700); err != nil {
		tb.Fatal(err)
	}

	tb.Cleanup(a.Close)
	a.start()

	return a
}

// Owner returns the owner's connection, the kind every client holds.
func (a *App) Owner() *Client { return a.owner }

// Engine returns a connection on the engine's socket. It claims no runs, so
// the server treats it as a stranger to a run another connection claimed.
func (a *App) Engine() *Client { return a.engine }

// Home returns the server's home folder, where it keeps its store and state.
func (a *App) Home() string { return a.home }

// UserHome returns the home folder the server treats as the owner's: where
// it looks for skills, and where a chat with no folder runs and reads. It is
// inside Home, never the real one.
func (a *App) UserHome() string { return filepath.Join(a.home, "user") }

// Clock returns the clock that times the server's waits the test decides.
func (a *App) Clock() *Clock { return a.clock }

// Server returns the full app, for operations outside the API such as sleep
// and maintenance. It is nil for an App that NewRegistry or NewRoutes made
// with a registry of their own.
func (a *App) Server() *app.App { return a.server }

// Restart stops the server as a signal stops it, so calls still running end
// as they do when the server stops, and starts it again on the same home.
// Owner and Engine connect again, and every other connection stays closed.
func (a *App) Restart() {
	a.t.Helper()
	a.Close()
	a.start()
}

// Move stops the server, moves its home to a new path as an owner renaming
// the folder would, and starts the server there. Owner and Engine connect again,
// and every other connection stays closed.
func (a *App) Move() {
	a.t.Helper()
	a.Close()
	moved := filepath.Join(a.t.TempDir(), "moved")
	if err := os.Rename(a.home, moved); err != nil {
		a.t.Fatal(err)
	}
	a.home = moved
	a.start()
}

// start starts the server on a.home, or serves a.registry when the test gave
// one, and connects Owner and Engine.
func (a *App) start() {
	a.t.Helper()

	registry, routes := a.registry, a.routes
	closeServer := func() error { return nil }
	if registry == nil {
		server, err := app.New(a.t.Context(), app.Options{
			Version:     "test",
			Build:       "test",
			Database:    filepath.Join(a.home, "nyte.db"),
			Workspace:   filepath.Join(a.home, "workspace"),
			Attachments: filepath.Join(a.home, "attachments"),
			Secrets:     filepath.Join(a.home, "secrets"),
			Home:        a.UserHome(),
			Name:        "Test Mac",
			Tailscale:   filepath.Join(a.home, "tailscale"),
			Trees:       filepath.Join(a.home, "trees"),
			After:       a.clock.after,
			Stop:        func() {},
		})
		if err != nil {
			a.t.Fatal(err)
		}
		// As the server does before it listens: the devices paired are
		// loaded, and Tailscale stays off until a test enables it.
		if err := server.Tailscale.Serve(a.t.Context(), nil); err != nil {
			a.t.Fatal(errors.Join(err, server.Close()))
		}

		a.server = server
		registry, routes, closeServer = server.API, server.Routes, server.Close
	}
	log := slog.New(slog.NewTextHandler(a.t.Output(), &slog.HandlerOptions{Level: slog.LevelWarn}))
	serving, stopServing := context.WithCancel(context.Background())
	served := make(chan error, 1)

	go func() {
		served <- connections.Serve(serving, registry, log,
			connections.Socket{Path: a.owner.socket, Admit: connections.Owner, Routes: routes},
			connections.Socket{Path: a.engine.socket, Admit: connections.Engine})
	}()

	a.mu.Lock()
	a.stopped, a.serving = false, registry
	a.stop = func() {
		stopServing()

		if err := errors.Join(<-served, closeServer()); err != nil {
			a.t.Errorf("the server stopped with %v", err)
		}
	}
	a.mu.Unlock()

	a.owner.connect(nil)
	a.engine.connect(nil)
}

// Device connects as a device the owner paired on the tailnet, with its node
// key and its name, on a socket of its own. Only the tailnet's word on which
// device is calling is faked. The server admits the device as the owner, as
// the tailnet gate admits a paired one. Its socket closes with the server and
// doesn't open again.
func (a *App) Device(key, name string) *Client {
	a.t.Helper()

	a.mu.Lock()
	a.dialedDevices++
	socket, registry := filepath.Join(a.sockets, fmt.Sprintf("d%d", a.dialedDevices)), a.serving
	a.mu.Unlock()

	device := &api.Device{Key: key, Name: name}
	serving, stopServing := context.WithCancel(context.Background())
	served := make(chan error, 1)
	go func() {
		served <- connections.Serve(serving, registry, slog.New(slog.NewTextHandler(a.t.Output(), &slog.HandlerOptions{Level: slog.LevelWarn})),
			connections.Socket{Path: socket, Admit: func(*http.Request, uint64) (api.Caller, error) { return api.Owner{Device: device}, nil }})
	}()

	a.mu.Lock()
	a.devices = append(a.devices, func() {
		stopServing()
		if err := <-served; err != nil {
			a.t.Errorf("the device's socket stopped with %v", err)
		}
	})
	a.mu.Unlock()

	c := &Client{app: a, socket: socket}
	c.connect(nil)
	return c
}

// Close stops the server and waits for the connections to close. It runs by
// itself when the test ends. Closing a stopped server does nothing.
func (a *App) Close() {
	a.mu.Lock()
	stop, stopped, dialed, devices := a.stop, a.stopped, a.dialed, a.devices
	a.stopped, a.dialed, a.devices = true, nil, nil
	a.mu.Unlock()

	if stopped || stop == nil {
		return
	}

	for _, stopDevice := range devices {
		stopDevice()
	}
	stop()

	for _, c := range dialed {
		_ = c.Close()
	}
}

// dial connects to socket, trying again until the server listens there. It
// fails the test after Patience.
func (a *App) dial(socket string, answer client.Answer, services ...string) *client.Client {
	a.t.Helper()

	deadline := time.Now().Add(Patience)

	for {
		c, err := client.DialServing(a.t.Context(), socket, answer, services...)
		if err == nil {
			// The server takes up the services a connection offers just after the handshake answers, so
			// a call on another connection could still find them unserved. An answer on this connection
			// comes after they are taken up.
			if len(services) > 0 {
				ctx, cancel := context.WithTimeout(a.t.Context(), Patience)
				answered := c.Call(ctx, "server.version", struct{}{}, nil)
				cancel()
				if answered != nil {
					a.t.Fatalf("the server didn't answer a connection serving %v: %v", services, answered)
				}
			}
			a.mu.Lock()
			a.dialed = append(a.dialed, c)
			a.mu.Unlock()

			return c
		}

		if time.Now().After(deadline) {
			a.t.Fatalf("the server never listened on %s: %v", socket, err)
		}

		runtime.Gosched()
	}
}

// NewID returns a new ID of kind, such as chat or entry, made the way a
// client makes the IDs it sends.
func NewID(kind string) string {
	return kind + "_" + uuid.NewV7().String()
}

// T returns the test the server runs for. The packages that fake the
// server's parties use it.
func (a *App) T() testing.TB { return a.t }
