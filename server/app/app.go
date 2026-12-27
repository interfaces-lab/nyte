package app

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"slices"
	"sync"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/broker"
	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/internal/agentenv"
	"github.com/interfaces-lab/nyte/server/internal/data"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/internal/ownerenv"
	"github.com/interfaces-lab/nyte/server/internal/tree"
	"github.com/interfaces-lab/nyte/server/modules/activity"
	"github.com/interfaces-lab/nyte/server/modules/attachments"
	"github.com/interfaces-lab/nyte/server/modules/canvas"
	"github.com/interfaces-lab/nyte/server/modules/capabilities"
	"github.com/interfaces-lab/nyte/server/modules/code"
	"github.com/interfaces-lab/nyte/server/modules/debug"
	"github.com/interfaces-lab/nyte/server/modules/declared"
	"github.com/interfaces-lab/nyte/server/modules/desks"
	"github.com/interfaces-lab/nyte/server/modules/extensions"
	"github.com/interfaces-lab/nyte/server/modules/imports"
	"github.com/interfaces-lab/nyte/server/modules/language"
	"github.com/interfaces-lab/nyte/server/modules/launch"
	"github.com/interfaces-lab/nyte/server/modules/models"
	"github.com/interfaces-lab/nyte/server/modules/moves"
	"github.com/interfaces-lab/nyte/server/modules/observe"
	"github.com/interfaces-lab/nyte/server/modules/ports"
	"github.com/interfaces-lab/nyte/server/modules/problems"
	"github.com/interfaces-lab/nyte/server/modules/resources"
	"github.com/interfaces-lab/nyte/server/modules/review"
	"github.com/interfaces-lab/nyte/server/modules/secrets"
	"github.com/interfaces-lab/nyte/server/modules/settings"
	"github.com/interfaces-lab/nyte/server/modules/tailscale"
	"github.com/interfaces-lab/nyte/server/modules/tailscale/tailnet"
	"github.com/interfaces-lab/nyte/server/modules/terminals"
	"github.com/interfaces-lab/nyte/server/modules/tests"
	"github.com/interfaces-lab/nyte/server/modules/workspaces"
	"github.com/interfaces-lab/nyte/server/store"
	"github.com/interfaces-lab/nyte/server/workspace"
)

type Options struct {
	Version string
	Build   string

	Database string

	Workspace string

	Tailscale string

	Tailnet tailnet.Join

	Attachments string

	// Moves is the folder the packages of moves.pack are kept in.
	Moves string

	Secrets string

	Home string

	Name     string
	Hostname string

	Trees string

	// Profiles is the folder the profiles nyte profile captures are kept in.
	Profiles string

	// Agents is what the server adds to the environment of what it starts for
	// an agent. New links its Bin to this executable.
	Agents agentenv.Env

	After func(time.Duration) <-chan time.Time

	Log *slog.Logger

	Stop func()
}

type App struct {
	services

	API *api.Registry

	Routes map[string]http.Handler

	Tailscale *tailscale.Node

	Trees *tree.Ledger

	store    *store.Store
	uploads  *attachments.Attachments
	data     *data.Server
	observer *observe.Observer

	maintaining sync.Mutex
}

type services struct {
	activity   *activity.Activity
	broker     *broker.Broker
	canvas     *canvas.Service
	chats      *chats.Chats
	code       *code.Code
	debug      *debug.Debug
	desks      *desks.Desks
	extensions *extensions.Extensions
	files      *workspace.Workspace
	imports    *imports.Imports
	language   *language.Language
	models     *models.Models
	moves      *moves.Moves
	name       *name
	ports      *ports.Ports
	resources  *resources.Resources
	review     *review.Review
	secrets    *secrets.Secrets
	settings   *settings.Settings
	tailscale  *tailscale.Node
	terminals  *terminals.Terminals
	tests      *tests.Tests
	workspaces *workspaces.Workspaces

	readMemory func() Memory
	schemaHash func() string

	started time.Time

	pausing sync.Mutex
	sleeps  int
	asleep  bool

	asked stopAsked
}

const (
	maintainEvery = time.Hour

	firstMaintenance = 2 * time.Minute

	snapshotsKeptFor = time.Hour

	uploadsKeptFor = 7 * 24 * time.Hour

	packagesKeptFor = 24 * time.Hour

	wakeGate = 45 * time.Second

	reapAfter = 2 * time.Second

	pauseWithin = 10 * time.Second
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
	Address string `json:"address,omitzero"`
	Home    string `json:"home,omitzero"`

	StartedAt  time.Time `json:"started_at,omitzero"`
	StoppingAt time.Time `json:"stopping_at,omitzero"`
	UnsavedID  string    `json:"unsaved_id,omitzero"`

	Revision     int `json:"revision"`
	OldestClient int `json:"oldest_client"`
}

func New(ctx context.Context, opts Options) (_ *App, failed error) {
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

	if opts.Agents != (agentenv.Env{}) {
		if err = opts.Agents.Link(); err != nil {
			return nil, errors.Join(err, st.Close())
		}
	}

	a.review = review.New(st, func() review.Files { return a.files })
	if err = a.review.Load(ctx); err != nil {
		return nil, errors.Join(err, st.Close())
	}
	a.files = workspace.New(opts.Workspace, a.review)
	defer func() {
		if failed != nil {
			failed = errors.Join(failed, a.files.Close())
		}
	}()
	if err = a.files.Restore(); err != nil && opts.Log != nil {
		opts.Log.Error("couldn't put back all the unsaved text the last server kept", "error", err)
	}
	a.models = models.New(st)
	if err = a.models.Restore(ctx); err != nil && opts.Log != nil {
		opts.Log.Error("couldn't bring back the providers the engine last published", "error", err)
	}
	a.resources = resources.New(st, opts.Home, a.addedPrompts)
	if err = a.resources.Load(ctx); err != nil {
		return nil, errors.Join(err, st.Close())
	}
	a.files.Trusts = a.resources.Trusts
	a.workspaces = workspaces.New(st, opts.Home)
	a.canvas = canvas.New(st)
	if a.activity, err = activity.New(activity.Options{
		Steer: func(ctx context.Context, chat id.Chat, question, text string) error {
			return a.chats.Answer(ctx, chat, question, text)
		},
		Wake: st.Wake,
		Blocked: func(chat id.Chat) {
			if err := a.chats.Resurface(context.WithoutCancel(ctx), chat); err != nil && opts.Log != nil {
				opts.Log.Error("couldn't bring back an archived chat that needs its owner", "chat", chat, "error", err)
			}
		},
	}); err != nil {
		return nil, errors.Join(err, st.Close())
	}
	if a.chats, err = chats.New(chats.Options{
		Store:     st,
		Folders:   a.files,
		Version:   opts.Version,
		Catalog:   a.models,
		Resources: a.resources,
		Trees:     a.Trees,
		Outputs:   opts.Attachments,
		Review:    a.review,
		Asking:    a.activity.Asking,
		ToolInput: a.canvas.ToolInput,
		ReplyText: a.canvas.ReplyText,
		Present:   func(tool string) (chats.ToolView, bool) { return a.broker.Present(tool) },
		Optional: chats.Optional{
			After:   opts.After,
			StopJob: func(ctx context.Context, job id.Terminal) error { return a.terminals.Stop(ctx, job) },
			Ended: func(ended chats.Ended) {
				a.observer.Ended(ended)
				a.debug.RunEnded(ended.Chat)
			},
		},
	}); err != nil {
		return nil, errors.Join(err, st.Close())
	}
	a.settings = settings.New(st, builtIn, builtInSections)
	a.extensions = extensions.New(st, a.settings, a.chats)
	a.imports = imports.New(imports.Options{Store: st, Chats: a.chats, Models: a.models, Workspaces: a.workspaces, Home: opts.Home, Getenv: os.Getenv})
	a.moves = moves.New(moves.Options{Dir: opts.Moves, Attachments: opts.Attachments, Store: st, Files: a.files, Chats: a.chats, Models: a.models, Workspaces: a.workspaces})
	if a.name, err = loadName(ctx, st, opts.Name); err != nil {
		return nil, errors.Join(err, st.Close())
	}

	if err = a.chats.Recover(ctx); err != nil {
		return nil, errors.Join(err, st.Close())
	}

	a.uploads = attachments.New(opts.Attachments, a.chats)
	a.data = data.New(ctx, data.TicketTTL)
	st.OnDelete(a.activity.Withdraw)
	a.terminals = terminals.New(st, a.data, a.activity, st.ID(), opts.Agents, opts.Log)
	// What a folder declares in its .nyte/code.json is read in one place,
	// which is also where the owner's trust of the folder is checked.
	declares := declared.New(st, opts.Home)
	a.language = language.New(a.files, a.Trees, observe.Starts(declares.Language), a.resources)
	a.files.Formats = a.language.Format
	a.resources.TrustChanged = func() {
		a.files.Recheck()
		a.language.Recheck()
	}
	a.code = code.New(a.files, a.language, opts.After, code.Commands{Trees: a.Trees, Env: opts.Agents}, observe.Declares(declares.Code))
	// What a run left in its folder is checked once it has ended, through
	// code.check as a client calls it, and kept with the run for the owner.
	checks := a.code.Methods()
	a.observer = observe.New(observe.Options{
		Store:    st,
		Folders:  a.files,
		Check:    checks[slices.IndexFunc(checks, func(m api.Method) bool { return m.Name() == "code.check" })],
		Language: a.language,
		Enabled: func(ctx context.Context) bool {
			values, _, err := a.settings.Values(ctx, settings.Server)
			return err == nil && string(values[observe.Setting]) == "true"
		},
		Save:  a.chats.Observed,
		After: opts.After,
		Log:   opts.Log,
	})
	a.tests = tests.New(a.files, a.Trees, opts.Agents, opts.After, opts.Profiles, declares.Tests)
	a.debug = debug.New(a.Trees, opts.Agents, opts.After, declares.Adapters)
	lost, err := a.terminals.Recover(ctx)
	if err != nil {
		return nil, errors.Join(err, st.Close())
	}

	a.secrets = secrets.New(opts.Secrets)
	if err := a.secrets.Expire(); err != nil {
		return nil, errors.Join(err, a.terminals.Close(), a.language.Close(), st.Close())
	}
	a.tailscale = tailscale.New(tailscale.Options{
		Dir:      opts.Tailscale,
		Join:     opts.Tailnet,
		ServerID: st.ID(),
		Hostname: opts.Hostname,
		Name: func() string {
			name, _ := a.name.now()
			return name
		},
		Log: opts.Log,
	})
	a.Tailscale = a.tailscale
	a.ports = ports.New(a.data)
	a.broker = broker.New(a.chats, a.files, a.terminals, a.activity, a.extensions, a.models, a.Trees, opts.Home, opts.Agents)
	a.broker.ReportLostJobs(ctx, lost)

	a.readMemory = a.memory
	a.schemaHash = schemaHash
	a.API = a.registry(opts, st.ID())
	a.API.Hold(ownerenv.Wait, storeOnly...)
	serveFile := http.HandlerFunc(a.files.ServeFile)
	a.Routes = map[string]http.Handler{
		"GET /api/files":       download(serveFile),
		"PUT /api/files":       serveFile,
		"GET /api/attachments": download(a.uploads.Get),
		"PUT /api/attachments": http.HandlerFunc(a.uploads.Put),
		"GET /api/moves":       download(a.moves.Get),
		"PUT /api/moves":       http.HandlerFunc(a.moves.Put),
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

	sent, uploadsErr := store.SentFiles(ctx, a.store)
	if uploadsErr == nil {
		uploaded, uploadsErr = a.uploads.Prune(sent, now.Add(-uploadsKeptFor))
	}

	return Maintained{Objects: pruned.Objects, Indexes: pruned.Indexes, Uploads: uploaded.Uploads, Bytes: pruned.Bytes + uploaded.Bytes}, errors.Join(objectsErr, uploadsErr, a.moves.Expire(ctx, now.Add(-packagesKeptFor)), a.secrets.Expire(), a.store.Checkpoint(ctx))
}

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

// storeOnly are the methods an app's first window reads and those that ask
// after the server or stop it. They answer from the store and from memory and
// start no program, so they don't wait for the owner's environment.
var storeOnly = []string{
	"server.version", "server.watch", "server.memory", "server.stop",
	"desks.watch", "desks.create", "desks.change", "chats.watch", "turns.watch",
	"activity.watch", "models.watch", "settings.watch",
}

// Warm asks git about the owner's workspaces before a window does. Git is
// asked twice for each, one after the other, and a window waits for all of it.
func (a *App) Warm(ctx context.Context) {
	ctx, seen := context.WithCancel(ctx)
	defer seen()
	_, _ = a.API.Call(ctx, api.Owner{}, "workspaces.watch", nil, func(jsontext.Value) error {
		seen()
		return ctx.Err()
	})
}

func Manifest() api.Manifest {
	s := services{
		activity:   nil,
		canvas:     canvas.New(nil),
		chats:      nil,
		code:       code.New(nil, nil, nil, code.Commands{}, nil),
		debug:      debug.New(nil, agentenv.Env{}, nil, nil),
		desks:      desks.New(nil),
		files:      workspace.New("", nil),
		imports:    imports.New(imports.Options{}),
		language:   language.New(nil, nil, nil, nil),
		models:     models.New(nil),
		moves:      moves.New(moves.Options{}),
		ports:      ports.New(nil),
		resources:  resources.New(nil, "", nil),
		review:     review.New(nil, nil),
		secrets:    secrets.New(""),
		settings:   settings.New(nil, builtIn, builtInSections),
		tailscale:  tailscale.New(tailscale.Options{}),
		terminals:  terminals.New(nil, nil, nil, "", agentenv.Env{}, nil),
		tests:      tests.New(nil, nil, agentenv.Env{}, nil, "", nil),
		workspaces: workspaces.New(nil, ""),
	}
	s.extensions = extensions.New(nil, s.settings, nil)
	s.broker = broker.New(nil, nil, nil, nil, s.extensions, nil, nil, "", agentenv.Env{})
	return s.registry(Options{}, "").Manifest()
}

var schemaHash = sync.OnceValue(func() string { return Manifest().Hash() })

func (a *App) Pause(ctx context.Context) error {
	a.pausing.Lock()
	defer a.pausing.Unlock()

	a.sleeps++
	a.asleep = true
	return a.chats.Pause(ctx)
}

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

// Observing counts the runs whose folders wait to be checked or are being,
// and answers with what closes when the count changes.
func (a *App) Observing() (int, <-chan struct{}) { return a.observer.Busy() }

// Costs returns what the store was asked to do since it was last called.
func (a *App) Costs() store.Costs { return a.store.TakeCosts() }

func (a *App) Close() error {
	a.data.Close()
	a.secrets.Close()
	a.observer.Close()

	a.pausing.Lock()
	a.chats.Close()
	a.pausing.Unlock()
	a.canvas.Close()

	return errors.Join(a.Tailscale.Close(), a.debug.Close(), a.language.Close(), a.terminals.Close(), a.files.Close(), a.store.Close())
}

func (s *services) registry(opts Options, serverID string) *api.Registry {
	revision := api.CurrentRevision()

	about := func() versionResult {
		name, _ := s.name.now()
		address, _ := s.tailscale.Address()
		return versionResult{Version: opts.Version, Build: opts.Build, Schema: s.schemaHash(), ID: serverID, Name: name, Address: address, Home: opts.Home, StartedAt: s.started, StoppingAt: s.asked.since(), UnsavedID: s.files.UnsavedID(), Revision: revision.Number, OldestClient: revision.OldestClient}
	}

	r := api.NewRegistry(slices.Concat(
		[]api.Method{
			api.Define("server.version", "Report the server's version, its build, its schema, its ID, its name, its tailnet address and the home folder of the user it runs as. The build is a short hash of the server's executable, so two servers with the same version can still be told apart. The schema is the hash at the top of the API manifest. The revision counts the changes to what clients see of the API, and a server of an earlier version, which leaves it out, is at 0. A client knows from its generated types the revision each method and param came in, so it can turn off what this server lacks. oldest_client is the oldest revision a client can be generated from and still read every answer: an older one has to be updated. The ID is made once with the server's store, so a client can tell that an address now leads to another server: save a server under its ID, never under its name or address, which both change. The name is what the owner calls the server, set with server.rename. Until they set one, it is the machine's name followed by what tells this server apart from others on the same machine, such as Studio (dev). The address is where the tailnet reaches the server now, such as https://studio-nyte.tail1234.ts.net, absent while it has none. started_at is when this server started, so a client can say how long it has run. A server of an earlier version leaves it out. stopping_at is when server.stop was called, while it hasn't refused: a stop takes well under 30 seconds to answer, so a server that still reports it after that hangs. unsaved_id names the unsaved text of documents that this server and those before it were given. It stays the same over a restart that kept all of it, and is another when some may be lost, as in a crash. So a client gives unsaved text that a server took back only to a server with another unsaved_id. A server of an earlier version leaves it out, and keeps no text when it stops.", func(context.Context, api.Caller, api.None) (versionResult, error) {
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
			api.Define("server.work", "Report in one read what the server is doing now, and so what stopping or restarting it costs. runs lists the runs queued, running or stopping in every chat, archived ones included, each with its fate. resumes: the run picks up where it left off on the next server, under the same ID, from the entries it saved. A queued run starts there. waits: a tool call is open, so the stop waits up to 10 seconds for it to end. A call still going after that is cut off, and its result says so. A run with external is cut off where it is, its engine running its own tools as Claude Code, Codex and ACP agents do; its model names the agent. Either way the run then resumes. fails: the run was started with runs.continue, which nothing can take up again, so it fails as interrupted. stops: the run was already stopping and ends stopped. A run that fails starts the chat's waiting message, when waiting says there is one. terminals lists the terminals a command runs in, each by the name the owner knows it by. Their commands end with the server, unless resumes says the next server starts the program again. subagents lists those working inside an agent such as Claude Code after the run that started them ended. They end with the server, and their chat is told, which starts a run on the next one. documents lists the open documents with unsaved text, each by its absolute path. The server keeps that text as it stops, and the next one has it again as unsaved text. A server that is killed or crashes loses what was typed since it started: documents.save writes it to the file. debugging lists the programs under a debugger, which end with the server where they are. A client that asks the owner to confirm a stop names only what is lost: the runs that fail, the terminals that don't resume, the subagents, the programs under a debugger, and the waiting messages that start. To stop only when nothing is lost, call server.stop with if_safe, since work can start between this answer and a stop.", func(ctx context.Context, _ api.Owner, _ api.None) (Work, error) {
				return s.work(ctx)
			}, api.Repeatable),
			api.Define("server.stop", "Stop the server. It first pauses the runs, as the machine going to sleep does. It hands out no more runs, and lets go of each running run once it has no tool call open, so a tool is never cut off halfway. It waits up to 10 seconds for them, then stops. The calls in progress are canceled and answered, every connection closes, the terminals are hung up, the programs under a debugger are ended, and the store is closed last. The server has stopped once its sockets and its store are free. The next server queues the runs it let go again, under the same IDs, from the entries they saved. A tool call still open when the wait is over is cut off: its result says the server stopped, or has the outcome unknown when none could be saved. Its run, and an external run, is queued again the same way, and no call is run twice. Only a run started with runs.continue fails as interrupted, and its chat's waiting message starts. The call answers once the runs are paused, just before the server stops. With if_safe, the server stops only when that loses nothing. If a run is external, a run has a tool call open, a terminal's command would end and not resume, a subagent works inside an agent, a program is under a debugger, or a document has unsaved text, the call fails with conflict and a message that names what, and the server carries on. It looks before it pauses anything and again once the runs are paused. Work that starts in between is what the second look finds: the runs let go of are then queued again and go on from the entries they saved, as after sleep. With if_saved, only a document with unsaved text keeps the server from stopping: the call then fails with conflict before anything is paused. Unsaved text is kept: the server writes it to files of its own before it waits for anything, and the next one puts it back in the documents before it answers a call. A file that changed on disk meanwhile is then a conflict. With if_kept, the call fails with conflict and names the files when some of that text can't be written, and the server carries on; without it the server stops all the same, and lost names them. Once the server has begun to stop, a call that changes a document or its unsaved text is refused with canceled, so no text is taken and then lost, and none that was dropped comes back.", func(ctx context.Context, _ api.Owner, p stopParams) (stopResult, error) {
				var result stopResult
				err := s.asked.stop(func() (err error) {
					if p.IfSafe {
						return s.stopIfSafe(ctx, opts)
					}
					result, err = s.stop(ctx, p, opts)
					return err
				})
				return result, err
			}, api.Local),
		},
		s.activity.Methods(),
		s.chats.Methods(),
		s.models.Methods(),
		s.broker.Methods(),
		s.settings.Methods(),
		s.extensions.Methods(),
		s.secrets.Methods(),
		capabilities.Methods(),
		launch.Methods(),
		s.canvas.Methods(),
		s.files.Methods(),
		s.review.Methods(),
		s.terminals.Methods(),
		s.language.Methods(),
		problems.New(s.files, s.language, s.chats.AtWork).Methods(),
		s.code.Methods(),
		s.tests.Methods(),
		s.debug.Methods(),
		s.tailscale.Methods(),
		s.resources.Methods(),
		s.workspaces.Methods(),
		s.imports.Methods(),
		s.moves.Methods(),
		s.desks.Methods(),
		s.ports.Methods(),
	)...)

	return r
}

var builtIn = []settings.Declaration{
	{ID: "chats.settle_after", Title: "Settle stopped chats after", Description: "Failed chats and chats you stopped move to Settled once nothing new happens in them for this long.", Page: settings.PageGeneral, Section: "Chats", Type: settings.TypeChoice, Default: []byte(`"7"`), Choices: []settings.Choice{{Value: "1", Title: "1 day"}, {Value: "3", Title: "3 days"}, {Value: "7", Title: "7 days"}, {Value: "14", Title: "14 days"}, {Value: "never", Title: "Never"}}},
	{ID: "agents.sleep", Title: "Keep the Mac awake", Description: "When the Nyte server keeps the Mac from going to sleep on its own, whatever app is open. While agents work, it does so while a run is working or a paired device is connected, and for 10 minutes after. Always on power adapter, it also does so whenever the Mac is plugged in. Never lets the Mac sleep, which pauses the agents. The display can turn off in every case. Closing the lid or choosing Sleep sleeps it either way: the runs working then pause, and go on once it wakes and its network is back, or 45 seconds after it wakes.", Page: settings.PageServer, Section: "Agents", Type: settings.TypeChoice, Default: []byte(`"keep_awake"`), Choices: []settings.Choice{{Value: "keep_awake", Title: "While agents work"}, {Value: "power_adapter", Title: "Always on power adapter"}, {Value: "pause", Title: "Never"}}},
	{ID: inlineUISetting, Title: "Inline UI in replies", Description: "Agents may write small interactive views, such as a few numbers side by side, a short table or a control, straight into a reply as a ui code block, which the reply draws in place. Clients that can't draw one show its source.", Page: settings.PageServer, Section: "Agents", Type: settings.TypeSwitch, Default: []byte("false")},
	{ID: observe.Setting, Title: "Check code after runs", Description: "When a run that changed files ends, the server checks the folders it changed, with their language servers and with the checkers a trusted folder declares, and shows you the errors that are new under the turn. The agent is told nothing.", Page: settings.PageServer, Section: "Agents", Type: settings.TypeSwitch, Default: []byte("true")},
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
