package app

import (
	"context"
	"encoding/json/v2"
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
	"github.com/interfaces-lab/nyte/server/push"
	"github.com/interfaces-lab/nyte/server/resources"
	"github.com/interfaces-lab/nyte/server/secrets"
	"github.com/interfaces-lab/nyte/server/settings"
	"github.com/interfaces-lab/nyte/server/store"
	"github.com/interfaces-lab/nyte/server/tailscale"
	"github.com/interfaces-lab/nyte/server/terminals"
	"github.com/interfaces-lab/nyte/server/tree"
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

	// Trees is where the server records the process trees of its agents
	// before they start, so it ends what a crash left running when it starts.
	Trees string

	// After times Stop's wait for an engine to confirm; time.After when nil.
	After func(time.Duration) <-chan time.Time

	// APNs is where pushes go; Apple's hosts when zero.
	APNs push.APNs

	Log  *slog.Logger
	Stop func()
}

type App struct {
	API *api.Registry

	Routes map[string]http.Handler

	Tailscale *tailscale.Node

	// Trees records the trees the server starts beside the app, such as the
	// engine's.
	Trees *tree.Ledger

	store     *store.Store
	chats     *chats.Chats
	settings  *settings.Settings
	files     *workspace.Workspace
	uploads   *attachments.Attachments
	secrets   *secrets.Secrets
	terminals *terminals.Terminals
	language  *language.Language
	data      *data.Server
	pushes    *push.Push

	maintaining sync.Mutex
	pausing     sync.Mutex
	sleeps      int
}

const (
	maintainEvery = time.Hour

	snapshotsKeptFor = time.Hour

	uploadsKeptFor = 7 * 24 * time.Hour

	wakeGate = 45 * time.Second

	reapAfter = 2 * time.Second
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

	var trees *tree.Ledger
	if opts.Trees != "" {
		if trees, err = tree.OpenLedger(opts.Trees, reapAfter); trees == nil {
			return nil, errors.Join(err, records.Close())
		}
		if err != nil && opts.Log != nil {
			opts.Log.Error("couldn't end everything a server before this one left running", "error", err)
		}
	}

	files := workspace.New(workspace.Options{Dir: opts.Workspace})
	choices := models.New(records)
	if err := choices.Restore(ctx); err != nil && opts.Log != nil {
		opts.Log.Error("couldn't bring back the providers the engine last published", "error", err)
	}
	folderResources := resources.New(records, opts.Home)
	spaces := workspaces.New(records, opts.Home)
	conversations := chats.New(records, files, opts.Version, choices, folderResources)
	conversations.Outputs = opts.Attachments
	conversations.Trees, conversations.After = trees, opts.After
	owned := settings.New(records, builtIn)
	added := extensions.New(records, owned, conversations)

	folderResources.Add(added)

	if err = conversations.Recover(ctx); err != nil {
		return nil, errors.Join(err, records.Close())
	}

	serveFile := http.HandlerFunc(files.ServeFile)
	uploads := attachments.New(opts.Attachments, conversations)
	channel := data.New(ctx, data.TicketTTL)
	shells, servers := terminals.New(records, channel, opts.Log), language.New(files)

	if err = shells.Recover(ctx); err != nil {
		return nil, errors.Join(err, records.Close())
	}

	kept := secrets.New(opts.Secrets)
	if err := kept.Expire(); err != nil {
		return nil, errors.Join(err, shells.Close(), servers.Close(), files.Close(), records.Close())
	}
	doing := activity.New(conversations.Answer)
	doing.Wake, conversations.Asking = records.Wake, doing.Asking
	records.OnDelete(doing.Withdraw)
	pushes := push.New(push.Options{Store: records, Settings: owned, Activity: doing, ServerID: records.ID(), APNs: opts.APNs, Log: opts.Log})
	records.Ended = pushes.Ended
	remote := tailscale.New(tailscale.Options{Dir: opts.Tailscale, ServerID: records.ID(), Log: opts.Log, Paired: pushes.Keep})
	if err := pushes.Start(); err != nil {
		return nil, errors.Join(err, shells.Close(), servers.Close(), files.Close(), records.Close())
	}

	return &App{
		API:       registry(opts, records.ID(), canvas.New(records), doing, conversations, choices, files, shells, servers, remote, folderResources, spaces, ports.New(channel), owned, added, kept, pushes),
		Tailscale: remote,
		Trees:     trees,
		Routes: map[string]http.Handler{
			"GET /api/files":       download(serveFile),
			"PUT /api/files":       serveFile,
			"GET /api/attachments": download(uploads.Get),
			"PUT /api/attachments": http.HandlerFunc(uploads.Put),
			"GET " + data.Path:     channel,
		},
		store:     records,
		chats:     conversations,
		settings:  owned,
		files:     files,
		uploads:   uploads,
		secrets:   kept,
		terminals: shells,
		language:  servers,
		data:      channel,
		pushes:    pushes,
	}, nil
}

// Files share the web UI's origin. Never let a document run there as the owner.
func download(serve http.HandlerFunc) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Disposition", "attachment")
		w.Header().Set("Content-Security-Policy", "sandbox")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		serve(w, r)
	})
}

func (a *App) Maintain(ctx context.Context) (Maintained, error) {
	a.maintaining.Lock()
	defer a.maintaining.Unlock()

	values, _, err := a.settings.Values(ctx, settings.Server)
	var days int
	if err == nil {
		err = json.Unmarshal(values["storage.snapshot_days"], &days)
	}
	if err != nil {
		return Maintained{}, err
	}

	now := time.Now()

	pruned, objectsErr := a.files.Prune(ctx, func(ctx context.Context) ([]string, error) {
		return store.SnapshotRoots(ctx, a.store, now.AddDate(0, 0, -days))
	}, now.Add(-snapshotsKeptFor))

	var uploaded attachments.Pruned

	uploadsErr := a.store.WithSentFiles(ctx, func(sent []string) error {
		var err error
		uploaded, err = a.uploads.Prune(sent, now.Add(-uploadsKeptFor))
		return err
	})

	return Maintained{Objects: pruned.Objects, Indexes: pruned.Indexes, Uploads: uploaded.Uploads, Bytes: pruned.Bytes + uploaded.Bytes}, errors.Join(objectsErr, uploadsErr, a.secrets.Expire(), a.store.Checkpoint(ctx))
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

	return registry(Options{}, "", canvas.New(nil), activity.New(conversations.Answer), conversations, models.New(nil), workspace.New(workspace.Options{}), terminals.New(nil, nil, nil), language.New(nil), tailscale.New(tailscale.Options{}), resources.New(nil, ""), workspaces.New(nil, ""), ports.New(nil), owned, extensions.New(nil, owned, conversations), secrets.New(""), push.New(push.Options{})).Manifest()
}

func (a *App) Pause(ctx context.Context) error {
	a.pausing.Lock()
	defer a.pausing.Unlock()

	a.sleeps++
	values, _, err := a.settings.Values(ctx, settings.Server)
	if err != nil || string(values["agents.pause_on_sleep"]) == "false" {
		return err
	}

	return a.chats.Pause(ctx)
}

// Wake resumes the agents once online returns, waiting wakeGate at most, so
// runs aren't claimed again on a network that is still coming back. Sleeping
// again before then keeps them paused until the next wake.
func (a *App) Wake(ctx context.Context, online func(context.Context)) error {
	a.pausing.Lock()
	sleeps := a.sleeps
	a.pausing.Unlock()

	gate, cancel := context.WithTimeout(ctx, wakeGate)
	defer cancel()
	online(gate)

	a.pausing.Lock()
	defer a.pausing.Unlock()

	if a.sleeps != sleeps || ctx.Err() != nil {
		return nil
	}
	return errors.Join(a.secrets.Expire(), a.chats.Resume(ctx))
}

func (a *App) Close() error {
	a.data.Close()
	a.secrets.Close()
	a.pushes.Close()

	a.pausing.Lock()
	a.chats.Close()
	a.pausing.Unlock()

	return errors.Join(a.Tailscale.Close(), a.language.Close(), a.terminals.Close(), a.files.Close(), a.store.Close())
}

func registry(opts Options, serverID string, drawn *canvas.Service, doing *activity.Activity, conversations *chats.Chats, choices *models.Models, files *workspace.Workspace, shells *terminals.Terminals, servers *language.Language, remote *tailscale.Node, folderResources *resources.Resources, spaces *workspaces.Workspaces, forwarding *ports.Ports, owned *settings.Settings, added *extensions.Extensions, kept *secrets.Secrets, pushes *push.Push) *api.Registry {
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
		broker.New(conversations, files, shells, doing, added, servers, opts.Home).Methods(),
		owned.Methods(),
		added.Methods(),
		kept.Methods(),
		capabilities.Methods(),
		drawn.Methods(),
		files.Methods(),
		shells.Methods(),
		servers.Methods(),
		remote.Methods(),
		folderResources.Methods(),
		spaces.Methods(),
		forwarding.Methods(),
		pushes.Methods(),
	)...)
	schema = r.Manifest().Hash()

	return r
}

var builtIn = append([]settings.Declaration{
	{ID: "agents.keep_awake", Title: "Keep the Mac awake while agents work", Description: "While a run is working, the Nyte app keeps the Mac from going to sleep on its own. Closing the lid or choosing Sleep still sleeps it, and the runs then pause or go on as the setting below says.", Section: "Agents", Type: settings.TypeSwitch, Default: []byte("false")},
	{ID: "agents.pause_on_sleep", Title: "Pause agents while the Mac sleeps", Description: "Runs that are working when the Mac goes to sleep are paused, and go on once it wakes and its network is back, or 45 seconds after it wakes.", Section: "Agents", Type: settings.TypeSwitch, Default: []byte("true")},
	{ID: "storage.snapshot_days", Title: "Keep run snapshots for (days)", Description: "Each run keeps its folder as it was before and after, and the text its edits replaced, so its changes can be reviewed for this many days after it ends. Older runs keep the list of files they changed and the lines added and removed.", Section: "Storage", Type: settings.TypeInteger, Default: []byte("30"), Min: new(1.0), Max: new(3650.0)},
	{ID: "notifications.enabled", Title: "Show notifications", Description: "Clients, and the iPhones paired once an APNs key is set below, notify the owner when a chat needs them, fails or is done, as the settings below choose.", Section: "Notifications", Type: settings.TypeSwitch, Default: []byte("true")},
	{ID: "notifications.waiting", Title: "Needs you", Description: "Notify when an agent asks a question or waits for an answer.", Section: "Notifications", Type: settings.TypeSwitch, Default: []byte("true")},
	{ID: "notifications.failed", Title: "Failed", Description: "Notify when a run fails.", Section: "Notifications", Type: settings.TypeSwitch, Default: []byte("true")},
	{ID: "notifications.done", Title: "Done", Description: "Notify when a run finishes.", Section: "Notifications", Type: settings.TypeSwitch, Default: []byte("false")},
	{ID: "notifications.subagents", Title: "Include subagent chats", Description: "Notify for the chats agents start, too.", Section: "Notifications", Type: settings.TypeSwitch, Default: []byte("false")},
	{ID: "notifications.dock", Title: "Badge and bounce the Dock icon", Description: "The Nyte app's Dock icon counts the chats that need you, and bounces when one starts to while Nyte isn't in front.", Section: "Notifications", Type: settings.TypeSwitch, Default: []byte("true")},
}, push.Settings...)
