package app

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"slices"

	"github.com/interfaces-lab/nyte/server/activity"
	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/attachments"
	"github.com/interfaces-lab/nyte/server/broker"
	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/data"
	"github.com/interfaces-lab/nyte/server/language"
	"github.com/interfaces-lab/nyte/server/models"
	"github.com/interfaces-lab/nyte/server/ports"
	"github.com/interfaces-lab/nyte/server/resources"
	"github.com/interfaces-lab/nyte/server/store"
	"github.com/interfaces-lab/nyte/server/tailscale"
	"github.com/interfaces-lab/nyte/server/terminals"
	"github.com/interfaces-lab/nyte/server/workspace"
)

type Options struct {
	Version  string
	Build    string
	Database string

	Workspace string

	Tailscale string

	Attachments string

	Home string

	Log  *slog.Logger
	Stop func()
}

type App struct {
	API *api.Registry

	Routes map[string]http.Handler

	Tailscale *tailscale.Node

	store     *store.Store
	files     *workspace.Workspace
	terminals *terminals.Terminals
	language  *language.Language
	data      *data.Server
}

type versionResult struct {
	api.Object

	Version string `json:"version"`
	Build   string `json:"build"`
	Schema  string `json:"schema"`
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
	folderResources := resources.New(records, opts.Home)
	conversations := chats.New(records, files, opts.Version, choices, folderResources)

	if err = conversations.Recover(ctx); err != nil {
		return nil, errors.Join(err, records.Close())
	}

	serveFile := http.HandlerFunc(files.ServeFile)
	uploads := attachments.New(opts.Attachments, conversations)
	shells, servers := terminals.New(records, opts.Log), language.New(files)

	if err = shells.Recover(ctx); err != nil {
		return nil, errors.Join(err, records.Close())
	}

	remote := tailscale.New(tailscale.Options{Dir: opts.Tailscale, ServerID: records.ID(), Log: opts.Log})
	channel := data.New(ctx, data.TicketTTL)

	return &App{
		API:       registry(opts, records.ID(), activity.New(), conversations, choices, files, shells, servers, remote, folderResources, ports.New(channel)),
		Tailscale: remote,
		Routes:    map[string]http.Handler{"GET /api/files": serveFile, "PUT /api/files": serveFile, "GET /api/attachments": http.HandlerFunc(uploads.Get), "PUT /api/attachments": http.HandlerFunc(uploads.Put), "GET " + data.Path: channel},
		store:     records,
		files:     files,
		terminals: shells,
		language:  servers,
		data:      channel,
	}, nil
}

func Manifest() api.Manifest {
	return registry(Options{}, "", activity.New(), chats.New(nil, nil, "", nil, nil), models.New(nil), workspace.New(workspace.Options{}), terminals.New(nil, nil), language.New(nil), tailscale.New(tailscale.Options{}), resources.New(nil, ""), ports.New(nil)).Manifest()
}

func (a *App) Close() error {
	a.data.Close()

	return errors.Join(a.Tailscale.Close(), a.language.Close(), a.terminals.Close(), a.files.Close(), a.store.Close())
}

func registry(opts Options, serverID string, doing *activity.Activity, conversations *chats.Chats, choices *models.Models, files *workspace.Workspace, shells *terminals.Terminals, servers *language.Language, remote *tailscale.Node, folderResources *resources.Resources, forwarding *ports.Ports) *api.Registry {
	var schema string

	r := api.NewRegistry(slices.Concat(
		[]api.Method{
			api.Define("server.version", "Report the server's version, its build, its schema, its ID and its machine's name. The build is a short hash of the server's executable, so two servers with the same version can still be told apart. The schema is the hash at the top of the API manifest, the same for every build that serves this API, so a client whose generated types carry another one knows the server runs a different version of the API. The ID is made once with the server's store, so a client can tell that an address now leads to another server.", func(context.Context, api.Caller, api.None) (versionResult, error) {
				name, _ := os.Hostname()

				return versionResult{Version: opts.Version, Build: opts.Build, Schema: schema, ID: serverID, Name: name}, nil
			}, api.Repeatable),
			api.Define("server.stop", "Stop the server. The calls in progress are canceled and answered, every connection closes, and the store is closed last; the server has stopped once its sockets and its store are free.", func(context.Context, api.Owner, api.None) (api.None, error) {
				opts.Stop()

				return api.None{}, nil
			}, api.Local),
		},
		doing.Methods(),
		conversations.Methods(),
		choices.Methods(),
		broker.New(conversations, files, shells, doing).Methods(),
		files.Methods(),
		shells.Methods(),
		servers.Methods(),
		remote.Methods(),
		folderResources.Methods(),
		forwarding.Methods(),
	)...)
	schema = r.Manifest().Hash()

	return r
}
