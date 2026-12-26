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
	"github.com/interfaces-lab/nyte/server/internal/agentenv"
	"github.com/interfaces-lab/nyte/server/internal/storetest"
)

const Patience = 30 * time.Second

type Params = map[string]any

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

	mu            sync.Mutex
	stop          func()
	dialed        []*client.Client
	devices       []func()
	dialedDevices int
	serving       *api.Registry
	stopped       bool
}

func New(tb testing.TB) *App {
	tb.Helper()

	return start(tb, nil, nil)
}

// Trusting is an owner who trusts the test's temporary folders. A folder that
// brings its own language server needs one to have it started.
func Trusting(tb testing.TB) *Client {
	tb.Helper()

	return New(tb).Trusting()
}

// Trusting trusts the test's temporary folders, and is the app's owner.
func (a *App) Trusting() *Client {
	a.t.Helper()
	a.owner.Call("workspace.trust", Params{"folder": filepath.Dir(a.t.TempDir()), "trusted": true}).AssertOK()

	return a.owner
}

func NewRegistry(tb testing.TB, registry *api.Registry) *App {
	tb.Helper()

	return start(tb, registry, nil)
}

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

	a := &App{t: tb, home: filepath.Dir(storetest.Database(tb)), sockets: sockets, registry: registry, routes: routes, clock: &Clock{t: tb, armed: make(chan struct{})}}
	a.owner = &Client{app: a, socket: filepath.Join(sockets, "o")}
	a.engine = &Client{app: a, socket: filepath.Join(sockets, "e")}
	if err := os.Mkdir(a.UserHome(), 0o700); err != nil {
		tb.Fatal(err)
	}

	tb.Cleanup(a.Close)
	a.start()

	return a
}

func (a *App) Owner() *Client { return a.owner }

func (a *App) Engine() *Client { return a.engine }

func (a *App) Home() string { return a.home }

func (a *App) UserHome() string { return filepath.Join(a.home, "user") }

func (a *App) Clock() *Clock { return a.clock }

func (a *App) Server() *app.App { return a.server }

func (a *App) Restart() {
	a.t.Helper()
	a.Close()
	a.start()
}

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
			Moves:       filepath.Join(a.home, "moves"),
			Secrets:     filepath.Join(a.home, "secrets"),
			Home:        a.UserHome(),
			Name:        "Test Mac",
			Tailscale:   filepath.Join(a.home, "tailscale"),
			Trees:       filepath.Join(a.home, "trees"),
			Profiles:    filepath.Join(a.home, "profiles"),
			Agents:      agentenv.Env{Home: a.home, Bin: filepath.Join(a.home, "bin")},
			After:       a.clock.after,
			Stop:        func() {},
		})
		if err != nil {
			a.t.Fatal(err)
		}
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

func (a *App) dial(socket string, answer client.Answer, services ...string) *client.Client {
	a.t.Helper()

	deadline := time.Now().Add(Patience)

	for {
		c, err := client.DialServing(a.t.Context(), socket, answer, services...)
		if err == nil {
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

func NewID(kind string) string {
	return kind + "_" + uuid.NewV7().String()
}

func (a *App) T() testing.TB { return a.t }

type failures struct {
	testing.TB

	mu   sync.Mutex
	said []string
}

func (f *failures) Errorf(format string, args ...any) {
	f.mu.Lock()
	f.said = append(f.said, fmt.Sprintf(format, args...))
	f.mu.Unlock()
}

func (f *failures) Fatalf(format string, args ...any) {
	f.Errorf(format, args...)
	runtime.Goexit()
}

func (f *failures) Helper() {}

// Failed runs assert against a TB that records its failures, and answers with them.
func Failed(t *testing.T, assert func(tb testing.TB)) []string {
	t.Helper()

	f := &failures{TB: t}
	done := make(chan struct{})

	go func() {
		defer close(done)
		assert(f)
	}()

	<-done

	return f.said
}
