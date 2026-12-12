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
	server   *app.App
	clock    *Clock

	owner  *Client
	engine *Client

	mu      sync.Mutex
	stop    func()
	dialed  []*client.Client
	stopped bool
}

// New starts a server in a temporary home, listening on Unix sockets of its
// own, and connects an owner and an engine to it. Its log goes to tb.Output.
// The server stops, and every connection closes, when the test ends.
func New(tb testing.TB) *App {
	tb.Helper()

	return NewRegistry(tb, nil)
}

// NewRegistry serves a domain's registry over the same sockets. The test owns
// its services. A nil registry starts the full app.
func NewRegistry(tb testing.TB, registry *api.Registry) *App {
	tb.Helper()

	sockets, err := os.MkdirTemp("/tmp", "nt-") //nolint:usetesting // tb.TempDir is too long for a Unix socket path.
	if err != nil {
		tb.Fatal(err)
	}

	tb.Cleanup(func() { _ = os.RemoveAll(sockets) })

	a := &App{t: tb, home: tb.TempDir(), sockets: sockets, registry: registry, clock: &Clock{t: tb, armed: make(chan struct{})}}
	a.owner = &Client{app: a, socket: filepath.Join(sockets, "o")}
	a.engine = &Client{app: a, socket: filepath.Join(sockets, "e")}
	if err := os.Mkdir(a.UserHome(), 0o700); err != nil {
		tb.Fatal(err)
	}

	tb.Cleanup(a.Close)
	a.start()

	return a
}

// Owner is the owner's connection, the one every client holds.
func (a *App) Owner() *Client { return a.owner }

// Engine is a connection on the engine's socket. It holds no claim, so to a
// run another connection claimed it is a stranger.
func (a *App) Engine() *Client { return a.engine }

// Home is the server's home, where its store and its state are kept.
func (a *App) Home() string { return a.home }

// UserHome is the server's isolated owner's home: where it looks for skills,
// and where a chat with no folder runs and reads.
func (a *App) UserHome() string { return filepath.Join(a.home, "user") }

// Clock times the server's waits that the test decides.
func (a *App) Clock() *Clock { return a.clock }

// Server exposes the full app for operations outside RPC, such as sleep and maintenance.
func (a *App) Server() *app.App { return a.server }

// Restart stops the server as a signal stops it, so the calls still running
// are canceled as the server stopping, and starts it again on the same home.
// Owner and Engine connect again; every other connection stays closed.
func (a *App) Restart() {
	a.t.Helper()
	a.Close()
	a.start()
}

// Move stops the server, moves its home to a new path, as an owner renames
// the folder, and starts the server there. Owner and Engine connect again;
// every other connection stays closed.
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

	registry := a.registry
	var routes map[string]http.Handler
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
			Tailscale:   filepath.Join(a.home, "tailscale"),
			Trees:       filepath.Join(a.home, "trees"),
			After:       a.clock.after,
			Stop:        func() {},
		})
		if err != nil {
			a.t.Fatal(err)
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
	a.stopped = false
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

// Close stops the server and waits for the connections to close.
func (a *App) Close() {
	a.mu.Lock()
	stop, stopped, dialed := a.stop, a.stopped, a.dialed
	a.stopped, a.dialed = true, nil
	a.mu.Unlock()

	if stopped || stop == nil {
		return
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

// NewID makes an ID of the kind given, such as chat or entry, the way a client
// makes the IDs it sends.
func NewID(kind string) string {
	return kind + "_" + uuid.NewV7().String()
}

// T is the test the server runs for, for the packages that fake its parties.
func (a *App) T() testing.TB { return a.t }
