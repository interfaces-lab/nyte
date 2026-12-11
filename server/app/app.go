package app

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"slices"
	"sync"
	"time"

	"github.com/interfaces-lab/nyte/server/activity"
	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/attachments"
	"github.com/interfaces-lab/nyte/server/broker"
	"github.com/interfaces-lab/nyte/server/canvas"
	"github.com/interfaces-lab/nyte/server/capabilities"
	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/data"
	"github.com/interfaces-lab/nyte/server/extensions"
	"github.com/interfaces-lab/nyte/server/language"
	"github.com/interfaces-lab/nyte/server/models"
	"github.com/interfaces-lab/nyte/server/ports"
	"github.com/interfaces-lab/nyte/server/resources"
	"github.com/interfaces-lab/nyte/server/secrets"
	"github.com/interfaces-lab/nyte/server/settings"
	"github.com/interfaces-lab/nyte/server/store"
	"github.com/interfaces-lab/nyte/server/tailscale"
	"github.com/interfaces-lab/nyte/server/terminals"
	"github.com/interfaces-lab/nyte/server/workspace"
	"github.com/interfaces-lab/nyte/server/workspaces"
)

type Options struct {
	Version  string
	Build    string
	Database string

	Workspace string

	Tailscale string

	Attachments string

	Secrets string

	Home string

	Log  *slog.Logger
	Stop func()
}

type App struct {
	API *api.Registry

	Routes map[string]http.Handler

	Tailscale *tailscale.Node

	store     *store.Store
	chats     *chats.Chats
	settings  *settings.Settings
	files     *workspace.Workspace
	uploads   *attachments.Attachments
	terminals *terminals.Terminals
	language  *language.Language
	data      *data.Server

	maintaining sync.Mutex
	pausing     sync.Mutex
}

const (
	maintainEvery = time.Hour

	snapshotsKeptFor = time.Hour

	uploadsKeptFor = 7 * 24 * time.Hour
)

type Maintained struct {
	Objects int
	Indexes int
	Uploads int

	Bytes int64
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
	spaces := workspaces.New(records, opts.Home)
	conversations := chats.New(records, files, opts.Version, choices, folderResources)
	owned := settings.New(records, builtIn)
	added := extensions.New(records, owned, conversations)

	folderResources.Add(added)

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
		API:       registry(opts, records.ID(), activity.New(), conversations, choices, files, shells, servers, remote, folderResources, spaces, ports.New(channel), owned, added, secrets.New(opts.Secrets)),
		Tailscale: remote,
		Routes:    map[string]http.Handler{"GET /api/files": serveFile, "PUT /api/files": serveFile, "GET /api/attachments": http.HandlerFunc(uploads.Get), "PUT /api/attachments": http.HandlerFunc(uploads.Put), "GET " + data.Path: channel},
		store:     records,
		chats:     conversations,
		settings:  owned,
		files:     files,
		uploads:   uploads,
		terminals: shells,
		language:  servers,
		data:      channel,
	}, nil
}

func (a *App) Maintain(ctx context.Context) (Maintained, error) {
	a.maintaining.Lock()
	defer a.maintaining.Unlock()

	now := time.Now()

	pruned, objectsErr := a.files.Prune(ctx, func(ctx context.Context) ([]string, error) {
		return store.SnapshotRoots(ctx, a.store)
	}, now.Add(-snapshotsKeptFor))

	var uploaded attachments.Pruned

	uploadsErr := a.store.Write(ctx, func(tx *store.Tx) error {
		sent, err := store.SentFiles(ctx, tx)
		if err == nil {
			uploaded, err = a.uploads.Prune(sent, now.Add(-uploadsKeptFor))
		}

		return err
	})

	return Maintained{Objects: pruned.Objects, Indexes: pruned.Indexes, Uploads: uploaded.Uploads, Bytes: pruned.Bytes + uploaded.Bytes}, errors.Join(objectsErr, uploadsErr, a.store.Checkpoint(ctx))
}

func (a *App) Upkeep(ctx context.Context, log *slog.Logger) {
	every := time.NewTicker(maintainEvery)
	defer every.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-every.C:
		}

		done, err := a.Maintain(ctx)
		if err != nil && ctx.Err() == nil {
			log.Warn("storage maintenance didn't finish; it runs again in an hour", "error", err)
		}

		log.Info("storage maintenance", "objects", done.Objects, "indexes", done.Indexes, "uploads", done.Uploads, "freed", done.Bytes)
	}
}

func Manifest() api.Manifest {
	conversations, owned := chats.New(nil, nil, "", nil, nil), settings.New(nil, builtIn)

	return registry(Options{}, "", activity.New(), conversations, models.New(nil), workspace.New(workspace.Options{}), terminals.New(nil, nil), language.New(nil), tailscale.New(tailscale.Options{}), resources.New(nil, ""), workspaces.New(nil, ""), ports.New(nil), owned, extensions.New(nil, owned, conversations), secrets.New("")).Manifest()
}

func (a *App) Pause(ctx context.Context) error {
	a.pausing.Lock()
	defer a.pausing.Unlock()

	values, _, err := a.settings.Values(ctx, settings.Server)
	if err != nil || string(values["agents.pause_on_sleep"]) == "false" {
		return err
	}

	return a.chats.Pause(ctx)
}

func (a *App) Resume(ctx context.Context) error {
	a.pausing.Lock()
	defer a.pausing.Unlock()

	return a.chats.Resume(ctx)
}

func (a *App) Close() error {
	a.data.Close()

	a.pausing.Lock()
	a.chats.Close()
	a.pausing.Unlock()

	return errors.Join(a.Tailscale.Close(), a.language.Close(), a.terminals.Close(), a.files.Close(), a.store.Close())
}

func registry(opts Options, serverID string, doing *activity.Activity, conversations *chats.Chats, choices *models.Models, files *workspace.Workspace, shells *terminals.Terminals, servers *language.Language, remote *tailscale.Node, folderResources *resources.Resources, spaces *workspaces.Workspaces, forwarding *ports.Ports, owned *settings.Settings, added *extensions.Extensions, kept *secrets.Secrets) *api.Registry {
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
		broker.New(conversations, files, shells, doing, added).Methods(),
		owned.Methods(),
		added.Methods(),
		kept.Methods(),
		capabilities.Methods(),
		canvas.New().Methods(),
		files.Methods(),
		files.DiffMethods(),
		shells.Methods(),
		shells.ScreenMethods(),
		servers.Methods(),
		remote.Methods(),
		folderResources.Methods(),
		spaces.Methods(),
		forwarding.Methods(),
	)...)
	schema = r.Manifest().Hash()

	return r
}

var builtIn = []settings.Declaration{
	{ID: "agents.pause_on_sleep", Title: "Pause agents while the Mac sleeps", Description: "Runs that are working when the Mac goes to sleep are paused, and go on when it wakes.", Section: "Agents", Type: settings.TypeSwitch, Default: []byte("true")},
	{ID: "notifications.enabled", Title: "Show notifications", Description: "Clients notify the owner when a chat needs them, fails or is done, as the settings below choose.", Section: "Notifications", Type: settings.TypeSwitch, Default: []byte("true")},
	{ID: "notifications.waiting", Title: "Needs you", Description: "Notify when an agent asks a question or waits for an answer.", Section: "Notifications", Type: settings.TypeSwitch, Default: []byte("true")},
	{ID: "notifications.failed", Title: "Failed", Description: "Notify when a run fails.", Section: "Notifications", Type: settings.TypeSwitch, Default: []byte("true")},
	{ID: "notifications.done", Title: "Done", Description: "Notify when a run finishes.", Section: "Notifications", Type: settings.TypeSwitch, Default: []byte("false")},
	{ID: "notifications.subagents", Title: "Include subagent chats", Description: "Notify for the chats agents start, too.", Section: "Notifications", Type: settings.TypeSwitch, Default: []byte("false")},
}
