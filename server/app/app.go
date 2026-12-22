// Package app builds the Nyte server. New opens the store, recovers what a
// server before it left behind, and wires every service into one API registry
// and one set of HTTP routes. The cli package serves an App on the server's
// sockets, and nytetest serves one for tests.
package app

import (
	"context"
	"encoding/json/v2"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"slices"
	"sync"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/broker"
	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/internal/data"
	"github.com/interfaces-lab/nyte/server/internal/id"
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
	// the work trees chats are made in, and the record of pushes.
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

	// API routes every method the server serves.
	API *api.Registry

	// Routes are the HTTP handlers the server serves besides the API, keyed
	// by pattern, such as "GET /api/files".
	Routes map[string]http.Handler

	// Tailscale is the server's node on the tailnet.
	Tailscale *tailscale.Node

	// Trees records the trees the server starts beside the app, such as the
	// engine's.
	Trees *tree.Ledger

	store   *store.Store
	uploads *attachments.Attachments
	data    *data.Server

	maintaining sync.Mutex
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

	// started is when the server started.
	started time.Time

	// pausing is held while the runs are paused for sleep, resumed, or
	// stopped by a server.stop that must lose nothing. sleeps counts the
	// times the machine went to sleep, and asleep says the runs are paused
	// for it now.
	pausing sync.Mutex
	sleeps  int
	asleep  bool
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

	// pauseWithin is how long server.stop waits for the runs to let go before
	// it stops the server under those still holding. It matches the 10
	// seconds the connections then get to drain, and the 10 an engine gets to
	// confirm a stop: long enough for most tool calls in flight, a test, a
	// build step or a push, to end on their own, and short enough that a
	// restart from Settings still reads as one. A run that waits on the model
	// lets go at once, so only a call still open waits this long.
	pauseWithin = 10 * time.Second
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

	StartedAt time.Time `json:"started_at,omitzero"`
}

// New opens the store at opts.Database, recovers what a server before this
// one left, and builds the services on it. The caller closes the App with
// [App.Close].
func New(ctx context.Context, opts Options) (*App, error) {
	started := time.Now().UTC()
	st, err := store.Open(ctx, opts.Database)
	if err != nil {
		return nil, err
	}
	a := &App{store: st}
	a.started = started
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
	a.resources.Add(promptAdder{extensions: a.extensions, settings: a.settings})

	if err = a.chats.Recover(ctx); err != nil {
		return nil, errors.Join(err, st.Close())
	}

	a.uploads = attachments.New(opts.Attachments, a.chats)
	a.data = data.New(ctx, data.TicketTTL)
	a.activity = activity.New(a.chats.Answer)
	a.activity.Wake, a.chats.Asking = st.Wake, a.activity.Asking
	a.activity.Blocked = func(chat id.Chat) {
		if err := a.chats.Resurface(context.WithoutCancel(ctx), chat); err != nil && opts.Log != nil {
			opts.Log.Error("couldn't bring back an archived chat that needs its owner", "chat", chat, "error", err)
		}
	}
	st.OnDelete(a.activity.Withdraw)
	a.terminals = terminals.New(st, a.data, opts.Log)
	a.terminals.Alert(a.activity, st.ID())
	a.language = language.New(a.files)
	a.language.Trees = a.Trees
	if err = a.terminals.Recover(ctx); err != nil {
		return nil, errors.Join(err, st.Close())
	}

	a.secrets = secrets.New(opts.Secrets)
	if err := a.secrets.Expire(); err != nil {
		return nil, errors.Join(err, a.terminals.Close(), a.language.Close(), a.files.Close(), st.Close())
	}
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
	a.chats.ToolInput = a.canvas.ToolInput
	a.chats.ReplyText = a.canvas.ReplyText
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

// Pause pauses the working agents as the machine goes to sleep. It pauses
// them whatever agents.sleep says, because that setting only decides whether
// the Mac may sleep on its own, and a Mac that sleeps takes the network away
// from the runs. [App.Wake] resumes them.
func (a *App) Pause(ctx context.Context) error {
	a.pausing.Lock()
	defer a.pausing.Unlock()

	a.sleeps++
	a.asleep = true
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
	a.asleep = false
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
		return versionResult{Version: opts.Version, Build: opts.Build, Schema: schema, ID: serverID, Name: name, Address: address, Home: opts.Home, StartedAt: s.started}
	}

	r := api.NewRegistry(slices.Concat(
		[]api.Method{
			api.Define("server.version", "Report the server's version, its build, its schema, its ID, its name, its tailnet address and the home folder of the user it runs as. The build is a short hash of the server's executable, so two servers with the same version can still be told apart. The schema is the hash at the top of the API manifest, the same for every build that serves this API, so a client whose generated types carry another one knows the server runs a different version of the API. The ID is made once with the server's store, so a client can tell that an address now leads to another server: save a server under its ID, never under its name or address, which both change. The name is what the owner calls the server, set with server.rename. Until they set one, it is the machine's name followed by what tells this server apart from others on the same machine, such as Studio (dev). The address is where the tailnet reaches the server now, such as https://studio-nyte.tail1234.ts.net, absent while it has none. started_at is when this server started, so a client can say how long it has run. A server of an earlier version leaves it out.", func(context.Context, api.Caller, api.None) (versionResult, error) {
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
			api.Define("server.rename", "Name the server, from its machine or from any device paired with it, and get what server.version reports now. Every client following server.watch is told. The server's tailnet device is named after it too, as its hostname in server.tailscale.watch: the name in lowercase, its words joined by hyphens, with nyte after them unless it has it, such as den-nyte for Den. The device is renamed where it stands, so the devices connected stay connected, and server.watch then tells them the new address. An empty name puts back the one the server started with, and the hostname it started with. A name longer than 64 bytes fails with bad_request.", func(ctx context.Context, _ api.Owner, p renameParams) (versionResult, error) {
				if err := s.name.rename(ctx, p.Name); err != nil {
					return versionResult{}, err
				}
				if err := s.tailscale.Rename(ctx, p.Name); err != nil {
					return versionResult{}, fmt.Errorf("server.rename: the server is renamed, but its tailnet device isn't: %w", err)
				}
				return about(), nil
			}),
			api.Define("server.memory", "Report what the server holds. footprint is the memory the system charges it, where the system can say. go_heap and go_held are the Go heap in use and what the Go runtime holds. sqlite, sqlite_peak and sqlite_limit are what SQLite holds now, the most it has held and the budget it keeps to. connections counts the connections open to the database. The rest is what the server runs for its clients: goroutines, the API calls in progress by method, what it keeps for each watch, and the terminals it holds. A client that went away leaves none of these behind. The server logs a warning when its footprint passes budget. Start the server with NYTE_PPROF=1 to read Go's heap profiles at /debug/pprof/ on debug.sock, beside the owner's socket.", func(context.Context, api.Owner, api.None) (Memory, error) {
				return s.readMemory(), nil
			}, api.Repeatable),
			api.Define("server.work", "Report in one read what the server is doing now, and so what stopping or restarting it costs. runs lists the runs queued, running or stopping in every chat, archived ones included, each with its fate. resumes: the run picks up where it left off on the next server, under the same ID, from the entries it saved. A queued run starts there. waits: a tool call is open, so the stop waits up to 10 seconds for it to end, and the run then resumes. A call still going after that is cut off and the run fails. fails: the run is external, its engine running its own tools as Claude Code, Codex and ACP agents do, so it can't pause and fails as interrupted. Its model names the agent. stops: the run was already stopping and ends stopped. A run that fails starts the chat's waiting message, when waiting says there is one. terminals lists the terminals a command runs in, each by the name the owner knows it by. Their commands end with the server, unless resumes says the next server starts the program again. documents lists the open documents with unsaved text, each by its absolute path. That text is only in the server's memory, so it is gone once the server stops: documents.save writes it to the file. A client that asks the owner to confirm a stop names only what is lost: the runs that fail, the terminals that don't resume, the documents with unsaved text, and the waiting messages that start. To stop only when nothing is lost, call server.stop with if_safe, since work can start between this answer and a stop.", func(ctx context.Context, _ api.Owner, _ api.None) (Work, error) {
				return s.work(ctx)
			}, api.Repeatable),
			api.Define("server.stop", "Stop the server. It first pauses the runs, as the machine going to sleep does. It hands out no more runs, and lets go of each running run once it has no tool call open, so a tool is never cut off halfway. It waits up to 10 seconds for them, then stops. The calls in progress are canceled and answered, every connection closes, the terminals are hung up, and the store is closed last. The server has stopped once its sockets and its store are free. The next server queues the runs it let go again, under the same IDs, from the entries they saved. A run still holding its claim when the wait is over, because a tool call was still open or because it is external, fails as interrupted when the next server starts, and its chat's waiting message starts. server.work says which runs those would be. The call answers once the runs are paused, just before the server stops. With if_safe, the server stops only when that loses nothing. If a run is external, a run has a tool call open, a terminal's command would end and not resume, or a document has unsaved text, the call fails with conflict and a message that names what, and the server carries on. It looks before it pauses anything and again once the runs are paused. Work that starts in between is what the second look finds: the runs let go of are then queued again and go on from the entries they saved, as after sleep. A document change that arrives as the server stops this way is refused with canceled, so no text is taken and then lost.", func(ctx context.Context, _ api.Owner, p stopParams) (api.None, error) {
				if p.IfSafe {
					return api.None{}, s.stopIfSafe(ctx, opts)
				}
				if err := s.chats.Drain(context.WithoutCancel(ctx), pauseWithin); err != nil && opts.Log != nil {
					opts.Log.Error("couldn't pause every run before stopping; those still holding fail as interrupted", "error", err)
				}
				opts.Stop()

				return api.None{}, nil
			}, api.Local),
		},
		s.activity.Methods(),
		s.chats.Methods(),
		s.models.Methods(),
		broker.New(s.chats, s.files, s.terminals, s.activity, s.extensions, s.language, s.models, opts.Home).Methods(),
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
	{ID: "chats.settle_after", Title: "Settle stopped chats after", Description: "Failed chats and chats you stopped move to Settled once nothing new happens in them for this long.", Page: settings.PageGeneral, Section: "Chats", Type: settings.TypeChoice, Default: []byte(`"7"`), Choices: []settings.Choice{{Value: "1", Title: "1 day"}, {Value: "3", Title: "3 days"}, {Value: "7", Title: "7 days"}, {Value: "14", Title: "14 days"}, {Value: "never", Title: "Never"}}},
	{ID: "agents.sleep", Title: "When the Mac sleeps", Description: "While a run is working or a paired device is connected, the Nyte server keeps the Mac from going to sleep on its own, whatever app is open, or lets it sleep and pauses the agents. Closing the lid or choosing Sleep sleeps it either way: the runs working then pause, and go on once it wakes and its network is back, or 45 seconds after it wakes.", Page: settings.PageServer, Section: "Agents", Type: settings.TypeChoice, Default: []byte(`"keep_awake"`), Choices: []settings.Choice{{Value: "keep_awake", Title: "Keep it awake"}, {Value: "pause", Title: "Pause agents"}}},
	{ID: inlineUISetting, Title: "Inline UI in replies", Description: "Agents may write small interactive views, such as a few numbers side by side, a short table or a control, straight into a reply as a ui code block, which the reply draws in place. Clients that can't draw one show its source.", Page: settings.PageServer, Section: "Agents", Type: settings.TypeSwitch, Default: []byte("false")},
	{ID: "storage.snapshot_days", Title: "Keep run snapshots for (days)", Description: "Each run keeps its folder as it was before and after, and the text its edits replaced, so its changes can be reviewed for this many days after it ends. Older runs keep the list of files they changed and the lines added and removed.", Page: settings.PageServer, Section: "Storage", Type: settings.TypeInteger, Default: []byte("30"), Min: new(1.0), Max: new(3650.0)},
	{ID: "notifications.when", Title: "Notify me when a chat", Description: "Clients notify the owner when a chat needs them, when its run fails, or when it finishes, as chosen here. Choosing none turns notifications off.", Page: settings.PageNotifications, Section: "Notifications", Type: settings.TypeMultiple, Default: []byte(`["waiting","failed"]`), Choices: []settings.Choice{{Value: "waiting", Title: "Needs you"}, {Value: "failed", Title: "Fails"}, {Value: "done", Title: "Finishes"}}},
	{ID: "notifications.subagents", Title: "Include subagent chats", Description: "Notify for the chats agents start, too.", Page: settings.PageNotifications, Section: "Notifications", Type: settings.TypeSwitch, Default: []byte("false")},
	{ID: "notifications.dock", Title: "Badge and bounce the Dock icon", Description: "The Nyte app's Dock icon counts the chats that need you, and bounces when one starts to while Nyte isn't in front.", Page: settings.PageNotifications, Section: "Notifications", Type: settings.TypeSwitch, Default: []byte("true")},
}

var builtInSections = []settings.Section{
	{Title: "Chats", Icon: "bubble"},
	{Title: "Notifications", Icon: "bell"},
	{Title: "Storage", Icon: "archive"},
}
