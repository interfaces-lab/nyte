// Package app builds the Nyte server. New opens the store, recovers what a
// server before it left behind, and wires every service into one API registry
// and one set of HTTP routes. The cli package serves an App on the server's
// sockets, and nytetest serves one for tests.
package app

import (
	"context"
	"encoding/json/v2"
	"errors"
	"log/slog"
	"net/http"
	"slices"
	"sync"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/broker"
	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/internal/data"
	"github.com/interfaces-lab/nyte/server/internal/tree"
	"github.com/interfaces-lab/nyte/server/modules/activity"
	"github.com/interfaces-lab/nyte/server/modules/attachments"
	"github.com/interfaces-lab/nyte/server/modules/canvas"
	"github.com/interfaces-lab/nyte/server/modules/capabilities"
	"github.com/interfaces-lab/nyte/server/modules/desks"
	"github.com/interfaces-lab/nyte/server/modules/extensions"
	"github.com/interfaces-lab/nyte/server/modules/language"
	"github.com/interfaces-lab/nyte/server/modules/models"
	"github.com/interfaces-lab/nyte/server/modules/ports"
	"github.com/interfaces-lab/nyte/server/modules/resources"
	"github.com/interfaces-lab/nyte/server/modules/review"
	"github.com/interfaces-lab/nyte/server/modules/secrets"
	"github.com/interfaces-lab/nyte/server/modules/settings"
	"github.com/interfaces-lab/nyte/server/modules/tailscale"
	"github.com/interfaces-lab/nyte/server/modules/terminals"
	"github.com/interfaces-lab/nyte/server/modules/workspaces"
	"github.com/interfaces-lab/nyte/server/store"
	"github.com/interfaces-lab/nyte/server/workspace"
)

// Options configures New. Its paths name the files and folders the server
// keeps its state in, which the CLI puts in the server folder of the Nyte
// home.
type Options struct {
	// Version and Build name the running server, as server.version reports
	// them.
	Version string
	Build   string

	// Database is the path of the store's SQLite database.
	Database string

	// Workspace is the folder of the server's own git data: run snapshots,
	// isolated copies and the record of pushes.
	Workspace string

	// Tailscale is the folder of the server's tailnet node.
	Tailscale string

	// Attachments is the folder of uploaded files and of tool output too long
	// to keep in a chat.
	Attachments string

	// Secrets is the folder of the owner's secrets.
	Secrets string

	// Home is the owner's home folder. Skills are found there, and a chat
	// with no folder runs there.
	Home string

	// Name is what the server is called until its owner names it, such as
	// the machine's name. Hostname is what it asks the tailnet to call it
	// until they choose that too.
	Name     string
	Hostname string

	// Trees is where the server records the process trees of its agents
	// before they start, so it ends what a crash left running when it starts.
	Trees string

	// After times the waits a test decides, such as how long stopping a run
	// waits for its engine to confirm. It is time.After when nil.
	After func(time.Duration) <-chan time.Time

	// Log receives what the server logs. It may be nil.
	Log *slog.Logger

	// Stop is called when a client calls server.stop.
	Stop func()
}

// App is a running server: its store, the services built on it, and the API
// and HTTP routes they serve.
type App struct {
	services

	API *api.Registry

	Routes map[string]http.Handler

	Tailscale *tailscale.Node

	// Trees records the trees the server starts beside the app, such as the
	// engine's.
	Trees *tree.Ledger

	store   *store.Store
	uploads *attachments.Attachments
	data    *data.Server

	maintaining sync.Mutex
	pausing     sync.Mutex
	sleeps      int
}

// services are the parts of the server that serve the API. Manifest builds
// them without a store to describe the API.
type services struct {
	activity   *activity.Activity
	canvas     *canvas.Service
	chats      *chats.Chats
	desks      *desks.Desks
	extensions *extensions.Extensions
	files      *workspace.Workspace
	language   *language.Language
	models     *models.Models
	name       *name
	ports      *ports.Ports
	resources  *resources.Resources
	review     *review.Review
	secrets    *secrets.Secrets
	settings   *settings.Settings
	tailscale  *tailscale.Node
	terminals  *terminals.Terminals
	workspaces *workspaces.Workspaces

	// readMemory reads what the server holds. Manifest leaves it nil.
	readMemory func() Memory
}

const (
	maintainEvery = time.Hour

	// firstMaintenance is how long after it starts the server first
	// maintains its storage, once what starting reads has settled, so space
	// a deletion freed comes back without waiting an hour.
	firstMaintenance = 2 * time.Minute

	snapshotsKeptFor = time.Hour

	uploadsKeptFor = 7 * 24 * time.Hour

	wakeGate = 45 * time.Second

	reapAfter = 2 * time.Second
)

// Maintained reports what one round of Maintain removed: snapshot objects and
// indexes, uploads, and the bytes they took.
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
	Address string `json:"address,omitzero"`
	Home    string `json:"home,omitzero"`
}

// New opens the store at opts.Database, recovers what a server before this
// one left, and builds the services on it.
func New(ctx context.Context, opts Options) (*App, error) {
	st, err := store.Open(ctx, opts.Database)
	if err != nil {
		return nil, err
	}
	a := &App{store: st}
	st.Log = opts.Log
	a.desks = desks.New(st)
	st.Forget = a.desks.Forget

	if opts.Trees != "" {
		if a.Trees, err = tree.OpenLedger(opts.Trees, reapAfter); a.Trees == nil {
			return nil, errors.Join(err, st.Close())
		}
		if err != nil && opts.Log != nil {
			opts.Log.Error("couldn't end everything a server before this one left running", "error", err)
		}
	}

	a.files = workspace.New(workspace.Options{Dir: opts.Workspace})
	a.review = review.New(st, a.files)
	if err = a.review.Load(ctx); err != nil {
		return nil, errors.Join(err, st.Close())
	}
	a.files.Review = a.review
	a.models = models.New(st)
	if err = a.models.Restore(ctx); err != nil && opts.Log != nil {
		opts.Log.Error("couldn't bring back the providers the engine last published", "error", err)
	}
	a.resources = resources.New(st, opts.Home)
	a.workspaces = workspaces.New(st, opts.Home)
	a.chats = chats.New(st, a.files, opts.Version, a.models, a.resources)
	a.chats.Outputs = opts.Attachments
	a.chats.Trees, a.chats.After = a.Trees, opts.After
	a.chats.Review = a.review
	a.settings = settings.New(st, builtIn, builtInSections)
	a.extensions = extensions.New(st, a.settings, a.chats)
	if a.name, err = loadName(ctx, st, opts.Name); err != nil {
		return nil, errors.Join(err, st.Close())
	}
	a.resources.Add(a.extensions)

	if err = a.chats.Recover(ctx); err != nil {
		return nil, errors.Join(err, st.Close())
	}

	a.uploads = attachments.New(opts.Attachments, a.chats)
	a.data = data.New(ctx, data.TicketTTL)
	a.terminals = terminals.New(st, a.data, opts.Log)
	a.language = language.New(a.files)
	a.language.Trees = a.Trees
	if err = a.terminals.Recover(ctx); err != nil {
		return nil, errors.Join(err, st.Close())
	}

	a.secrets = secrets.New(opts.Secrets)
	if err := a.secrets.Expire(); err != nil {
		return nil, errors.Join(err, a.terminals.Close(), a.language.Close(), a.files.Close(), st.Close())
	}
	a.activity = activity.New(a.chats.Answer)
	a.activity.Wake, a.chats.Asking = st.Wake, a.activity.Asking
	st.OnDelete(a.activity.Withdraw)
	a.tailscale = tailscale.New(tailscale.Options{
		Dir:      opts.Tailscale,
		ServerID: st.ID(),
		Hostname: opts.Hostname,
		Name: func() string {
			name, _ := a.name.now()
			return name
		},
		Log: opts.Log,
	})
	a.Tailscale = a.tailscale
	a.canvas = canvas.New(st)
	a.ports = ports.New(a.data)

	a.readMemory = a.memory
	a.API = a.registry(opts, st.ID())
	serveFile := http.HandlerFunc(a.files.ServeFile)
	a.Routes = map[string]http.Handler{
		"GET /api/files":       download(serveFile),
		"PUT /api/files":       serveFile,
		"GET /api/attachments": download(a.uploads.Get),
		"PUT /api/attachments": http.HandlerFunc(a.uploads.Put),
		"GET " + data.Path:     a.data,
	}
	return a, nil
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

// Maintain removes what the server no longer needs: snapshot data no run of
// the last storage.snapshot_days days refers to, uploads older than a week
// that no sent message holds, and expired secrets. It then checkpoints the
// store. Only one call runs at a time.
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

// Upkeep calls Maintain two minutes after the server starts and every hour
// after, until ctx ends, and logs what each round removed.
func (a *App) Upkeep(ctx context.Context, log *slog.Logger) {
	next := time.NewTimer(firstMaintenance)
	defer next.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-next.C:
		}
		next.Reset(maintainEvery)

		done, err := a.Maintain(ctx)
		if err != nil && ctx.Err() == nil {
			log.Warn("storage maintenance didn't finish; it runs again in an hour", "error", err)
		}

		log.Info("storage maintenance", "objects", done.Objects, "indexes", done.Indexes, "uploads", done.Uploads, "freed", done.Bytes)
	}
}

// Manifest describes the API every server of this build serves.
func Manifest() api.Manifest {
	s := services{
		canvas:     canvas.New(nil),
		chats:      chats.New(nil, nil, "", nil, nil),
		desks:      desks.New(nil),
		files:      workspace.New(workspace.Options{}),
		language:   language.New(nil),
		models:     models.New(nil),
		ports:      ports.New(nil),
		resources:  resources.New(nil, ""),
		review:     review.New(nil, nil),
		secrets:    secrets.New(""),
		settings:   settings.New(nil, builtIn, builtInSections),
		tailscale:  tailscale.New(tailscale.Options{}),
		terminals:  terminals.New(nil, nil, nil),
		workspaces: workspaces.New(nil, ""),
	}
	s.activity = activity.New(s.chats.Answer)
	s.extensions = extensions.New(nil, s.settings, s.chats)
	return s.registry(Options{}, "").Manifest()
}

// Pause pauses the working agents as the machine goes to sleep, unless the
// agents.pause_on_sleep setting is off. Wake resumes them.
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

// Close stops the services and closes the store.
func (a *App) Close() error {
	a.data.Close()
	a.secrets.Close()

	a.pausing.Lock()
	a.chats.Close()
	a.pausing.Unlock()

	return errors.Join(a.Tailscale.Close(), a.language.Close(), a.terminals.Close(), a.files.Close(), a.store.Close())
}

// registry gathers the API of every service, after the server's own methods.
func (s *services) registry(opts Options, serverID string) *api.Registry {
	var schema string

	about := func() versionResult {
		name, _ := s.name.now()
		address, _ := s.tailscale.Address()
		return versionResult{Version: opts.Version, Build: opts.Build, Schema: schema, ID: serverID, Name: name, Address: address, Home: opts.Home}
	}

	r := api.NewRegistry(slices.Concat(
		[]api.Method{
			api.Define("server.version", "Report the server's version, its build, its schema, its ID, its name, its tailnet address and the home folder of the user it runs as. The build is a short hash of the server's executable, so two servers with the same version can still be told apart. The schema is the hash at the top of the API manifest, the same for every build that serves this API, so a client whose generated types carry another one knows the server runs a different version of the API. The ID is made once with the server's store, so a client can tell that an address now leads to another server: save a server under its ID, never under its name or address, which both change. The name is what the owner calls the server, set with server.rename; until they do it is the machine's name, with what tells this server from another on the same machine after it, such as Studio (dev). The address is where the tailnet reaches the server now, such as https://studio-nyte.tail1234.ts.net, absent while it has none.", func(context.Context, api.Caller, api.None) (versionResult, error) {
				return about(), nil
			}, api.Repeatable),
			api.Stream("server.watch", "Follow what server.version reports. The first event is that, and another comes whenever the server's name or its tailnet address changes. A device that saved the server keeps both as the last event has them, so a server renamed on its machine reads the same everywhere and one whose address changed is still reached. Cancel the request to stop.", func(ctx context.Context, _ api.Caller, _ api.None, emit func(versionResult) error) (api.None, error) {
				var last versionResult
				for {
					_, renamed := s.name.now()
					_, moved := s.tailscale.Address()
					if now := about(); now != last {
						if err := emit(now); err != nil {
							return api.None{}, err
						}
						last = now
					}
					select {
					case <-renamed:
					case <-moved:
					case <-ctx.Done():
						return api.None{}, ctx.Err()
					}
				}
			}, api.Repeatable),
			api.Define("server.rename", "Name the server, from its machine or from any device paired with it, and get what server.version reports now. Every client following server.watch is told. An empty name puts back the one the server started with. A name longer than 64 bytes fails with bad_request.", func(ctx context.Context, _ api.Owner, p renameParams) (versionResult, error) {
				if err := s.name.rename(ctx, p.Name); err != nil {
					return versionResult{}, err
				}
				return about(), nil
			}),
			api.Define("server.memory", "Report what the server holds: its footprint, the memory the system charges it, where the system can say; the Go heap in use and what the Go runtime holds; what SQLite holds now, the most it has held and the budget it keeps to; the connections open to the database; and what it runs for its clients: goroutines, the API calls in progress by method, what it keeps for each watch, and the terminals it holds. A client that went away leaves none of these behind. Past budget the server logs a warning. Start the server with NYTE_PPROF=1 to read Go's heap profiles at /debug/pprof/ on debug.sock, beside the owner's socket.", func(context.Context, api.Owner, api.None) (Memory, error) {
				return s.readMemory(), nil
			}, api.Repeatable),
			api.Define("server.stop", "Stop the server. The calls in progress are canceled and answered, every connection closes, and the store is closed last; the server has stopped once its sockets and its store are free.", func(context.Context, api.Owner, api.None) (api.None, error) {
				opts.Stop()

				return api.None{}, nil
			}, api.Local),
		},
		s.activity.Methods(),
		s.chats.Methods(),
		s.models.Methods(),
		broker.New(s.chats, s.files, s.terminals, s.activity, s.extensions, s.language, opts.Home).Methods(),
		s.settings.Methods(),
		s.extensions.Methods(),
		s.secrets.Methods(),
		capabilities.Methods(),
		s.canvas.Methods(),
		s.files.Methods(),
		s.review.Methods(),
		s.terminals.Methods(),
		s.language.Methods(),
		s.tailscale.Methods(),
		s.resources.Methods(),
		s.workspaces.Methods(),
		s.desks.Methods(),
		s.ports.Methods(),
	)...)
	schema = r.Manifest().Hash()

	return r
}

var builtIn = []settings.Declaration{
	{ID: "agents.keep_awake", Title: "Keep the Mac awake while agents work or a device is connected", Description: "While a run is working or a paired device is connected, the Nyte server keeps the Mac from going to sleep on its own, whatever app is open. Closing the lid or choosing Sleep still sleeps it, and the runs then pause or go on as the setting below says.", Section: "Agents", Type: settings.TypeSwitch, Default: []byte("true")},
	{ID: "agents.pause_on_sleep", Title: "Pause agents while the Mac sleeps", Description: "Runs that are working when the Mac goes to sleep are paused, and go on once it wakes and its network is back, or 45 seconds after it wakes.", Section: "Agents", Type: settings.TypeSwitch, Default: []byte("true")},
	{ID: "storage.snapshot_days", Title: "Keep run snapshots for (days)", Description: "Each run keeps its folder as it was before and after, and the text its edits replaced, so its changes can be reviewed for this many days after it ends. Older runs keep the list of files they changed and the lines added and removed.", Section: "Storage", Type: settings.TypeInteger, Default: []byte("30"), Min: new(1.0), Max: new(3650.0)},
	{ID: "notifications.enabled", Title: "Show notifications", Description: "Clients notify the owner when a chat needs them, fails or is done, as the settings below choose.", Section: "Notifications", Type: settings.TypeSwitch, Default: []byte("true")},
	{ID: "notifications.waiting", Title: "Needs you", Description: "Notify when an agent asks a question or waits for an answer.", Section: "Notifications", Type: settings.TypeSwitch, Default: []byte("true")},
	{ID: "notifications.failed", Title: "Failed", Description: "Notify when a run fails.", Section: "Notifications", Type: settings.TypeSwitch, Default: []byte("true")},
	{ID: "notifications.done", Title: "Done", Description: "Notify when a run finishes.", Section: "Notifications", Type: settings.TypeSwitch, Default: []byte("false")},
	{ID: "notifications.subagents", Title: "Include subagent chats", Description: "Notify for the chats agents start, too.", Section: "Notifications", Type: settings.TypeSwitch, Default: []byte("false")},
	{ID: "notifications.dock", Title: "Badge and bounce the Dock icon", Description: "The Nyte app's Dock icon counts the chats that need you, and bounces when one starts to while Nyte isn't in front.", Section: "Notifications", Type: settings.TypeSwitch, Default: []byte("true")},
	{ID: "terminal.theme", Title: "Theme", Description: "The colours nyte uses in a terminal. Auto follows the terminal's own light or dark mode.", Section: "Terminal", Type: settings.TypeChoice, Default: []byte(`"auto"`), Choices: []settings.Choice{{Value: "auto", Title: "Auto"}, {Value: "dark", Title: "Dark"}, {Value: "light", Title: "Light"}}},
}

var builtInSections = []settings.Section{
	{Title: "Notifications", Icon: "bell"},
	{Title: "Storage", Icon: "archive"},
	{Title: "Terminal", Icon: "console"},
}
