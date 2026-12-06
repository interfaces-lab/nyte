// Package app builds the server's modules and gathers their methods into one
// registry.
package app

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"slices"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/broker"
	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/language"
	"github.com/interfaces-lab/nyte/server/models"
	"github.com/interfaces-lab/nyte/server/store"
	"github.com/interfaces-lab/nyte/server/tailscale"
	"github.com/interfaces-lab/nyte/server/terminals"
	"github.com/interfaces-lab/nyte/server/workspace"
)

type Options struct {
	Version  string
	Build    string
	Database string

	// Workspace is the folder the workspace module keeps its own files in.
	Workspace string

	// Tailscale is the folder the server's device on the owner's tailnet
	// keeps its identity in.
	Tailscale string

	Log  *slog.Logger
	Stop func()
}

type App struct {
	API *api.Registry

	// Routes are what the owner's socket serves over plain HTTP beside the
	// API: the bytes of files.
	Routes map[string]http.Handler

	// Tailscale is the server's device on the owner's tailnet. Whoever serves
	// the API hands it what to serve.
	Tailscale *tailscale.Node

	store     *store.Store
	files     *workspace.Workspace
	terminals *terminals.Terminals
	language  *language.Language
}

type versionResult struct {
	api.Object

	Version string `json:"version"`
	Build   string `json:"build"`
	ID      string `json:"id"`
	Name    string `json:"name"`
}

func New(ctx context.Context, opts Options) (*App, error) {
	records, err := store.Open(ctx, opts.Database)
	if err != nil {
		return nil, err
	}

	files := workspace.New(workspace.Options{Dir: opts.Workspace})
	choices := models.New(records)
	conversations := chats.New(records, files, opts.Version, choices)

	if err = conversations.Recover(ctx); err != nil {
		return nil, errors.Join(err, records.Close())
	}

	serveFile := http.HandlerFunc(files.ServeFile)
	shells, servers := terminals.New(), language.New(files)
	remote := tailscale.New(tailscale.Options{Dir: opts.Tailscale, Log: opts.Log})

	return &App{
		API:       registry(opts, records.ID(), conversations, choices, files, shells, servers, remote),
		Tailscale: remote,
		Routes:    map[string]http.Handler{"GET /api/files": serveFile, "PUT /api/files": serveFile},
		store:     records,
		files:     files,
		terminals: shells,
		language:  servers,
	}, nil
}

// Manifest describes the API this build serves. A method is described from
// its definition and never called, so no store is opened.
func Manifest() api.Manifest {
	return registry(Options{}, "", chats.New(nil, nil, "", nil), models.New(nil), workspace.New(workspace.Options{}), terminals.New(), language.New(nil), tailscale.New(tailscale.Options{})).Manifest()
}

func (a *App) Close() error {
	return errors.Join(a.Tailscale.Close(), a.language.Close(), a.terminals.Close(), a.files.Close(), a.store.Close())
}

func registry(opts Options, serverID string, conversations *chats.Chats, choices *models.Models, files *workspace.Workspace, shells *terminals.Terminals, servers *language.Language, remote *tailscale.Node) *api.Registry {
	return api.NewRegistry(slices.Concat(
		[]api.Method{
			api.Define("server.version", "Report the server's version, its build, its ID and its machine's name. The build is a short hash of the server's executable, so two servers with the same version can still be told apart. The ID is made once with the server's store, so a client can tell that an address now leads to another server.", func(context.Context, api.Caller, api.None) (versionResult, error) {
				name, _ := os.Hostname()

				return versionResult{Version: opts.Version, Build: opts.Build, ID: serverID, Name: name}, nil
			}),
			api.Define("server.stop", "Stop the server. The calls in progress are canceled and answered, every connection closes, and the store is closed last; the server has stopped once its sockets and its store are free.", func(context.Context, api.Owner, api.None) (api.None, error) {
				opts.Stop()

				return api.None{}, nil
			}),
		},
		conversations.Methods(),
		choices.Methods(),
		broker.New(conversations, files).Methods(),
		files.Methods(),
		shells.Methods(),
		servers.Methods(),
		remote.Methods(),
	)...)
}
