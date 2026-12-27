package cli

import (
	"bytes"
	"cmp"
	"context"
	"encoding/json/v2"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/spf13/cobra"
	"tailscale.com/util/dnsname"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/app"
	"github.com/interfaces-lab/nyte/server/client"
	"github.com/interfaces-lab/nyte/server/connections"
	"github.com/interfaces-lab/nyte/server/internal/agentenv"
	"github.com/interfaces-lab/nyte/server/internal/machine"
	"github.com/interfaces-lab/nyte/server/internal/ownerenv"
	"github.com/interfaces-lab/nyte/server/internal/power"
	"github.com/interfaces-lab/nyte/server/internal/procinfo"
	"github.com/interfaces-lab/nyte/server/internal/supervisor"
	"github.com/interfaces-lab/nyte/server/internal/tree"
	"github.com/interfaces-lab/nyte/server/internal/webui"
	"github.com/interfaces-lab/nyte/server/modules/tailscale"
	"github.com/interfaces-lab/nyte/server/modules/tailscale/tailnet"
	"github.com/interfaces-lab/nyte/server/modules/tailscale/tsnode"
	"github.com/interfaces-lab/nyte/server/modules/terminals"
	"github.com/interfaces-lab/nyte/server/store"
)

const (
	pollEvery = 10 * time.Millisecond
	// startWithin leaves a server time to migrate a big database: an index of a
	// few gigabytes of chats takes seconds to drop.
	startWithin = 50 * time.Second
	forceAfter  = 10 * time.Second
	endWithin   = 15 * time.Second
)

type serverInfo struct {
	Version   string    `json:"version"`
	Build     string    `json:"build"`
	Name      string    `json:"name"`
	StartedAt time.Time `json:"started_at"`
	// StoppingAt is when it was asked to stop. An older server doesn't say.
	StoppingAt time.Time `json:"stopping_at"`
}

// hangs says whether the server never got to the end of a stop.
func (s serverInfo) hangs() bool {
	return !s.StoppingAt.IsZero() && time.Since(s.StoppingAt) > answerWithin
}

type runOptions struct {
	engine bool
	node   string
	log    logLevel
}

func (o *runOptions) flags(cmd *cobra.Command) *cobra.Command {
	cmd.Flags().BoolVar(&o.engine, "engine", true, "start the engine with the server; --engine=false to run your own")
	cmd.Flags().StringVar(&o.node, "node", "", "the `PATH` of the Node or Electron that runs the engine, relative to nyte's folder (default: node on PATH)")
	cmd.Flags().Var(&o.log, "log-level", "how much the server logs: debug, info, warn or error")
	return cmd
}

func (o *runOptions) resolveNode(cmd string) error {
	if o.node == "" {
		return nil
	}
	node := o.node
	if !filepath.IsAbs(node) {
		self, err := procinfo.Executable()
		if err != nil {
			return err
		}
		node = filepath.Join(filepath.Dir(self), node)
	}
	if !isExecutableFile(node) {
		return usage(fmt.Sprintf("Can't run the engine with %s: it isn't an executable file", node), "nyte", "server", cmd, "--help")
	}
	o.node = node
	return nil
}

type logLevel struct{ slog.Level }

func (l *logLevel) Set(text string) error {
	if err := l.UnmarshalText([]byte(text)); err != nil {
		return fmt.Errorf("%q isn't a log level; use debug, info, warn or error", text)
	}
	return nil
}

func (l *logLevel) String() string { return strings.ToLower(l.Level.String()) }
func (*logLevel) Type() string     { return "level" }

func serverCommand(e *env) *cobra.Command {
	opts := &runOptions{}
	ifSafe, ifSaved, ifKept, force := false, false, false, false
	status := &cobra.Command{
		Use:   "status",
		Short: "Show whether the server is running, and where",
		Args:  noArgs,
		RunE:  func(*cobra.Command, []string) error { return e.status() },
	}
	status.Flags().BoolVar(&e.json, "json", false, "print the status as JSON")

	restart := opts.flags(&cobra.Command{
		Use:   "restart",
		Short: "Stop the server, then start this build and wait until it answers",
		Long: "Restarting stops the Nyte server as nyte server stop does, then starts this\n" +
			"build. The runs pick up where they left off, under the same IDs. A tool\n" +
			"call still going after 10 s, and a Claude Code, Codex or ACP chat, are cut\n" +
			"off first, and their runs go on from there.\n" +
			"Terminal commands end, except agents the server can resume, such as\n" +
			"claude.\n\n" +
			"With --if-safe, a server that would lose something keeps running. The\n" +
			"command then says what would be lost and exits 3. It also exits 3 when the\n" +
			"server is too old to tell. No other failure exits 3.\n\n" +
			"With --force, a server that doesn't answer within 10 s, or hangs as it stops,\n" +
			"is killed. Its runs pick up where they left off, and unsaved text in open\n" +
			"documents may be lost.\n\n" +
			"With --if-kept, the server keeps running when it can't keep all unsaved text\n" +
			"for its next start, as on a full disk. The command then names the documents\n" +
			"and exits 3.",
		Args: noArgs,
		RunE: func(*cobra.Command, []string) error {
			switch {
			case ifSafe:
				return e.restart(opts, stopServerIfSafe)
			case ifKept:
				return e.restart(opts, stopServerIfKept)
			case force:
				return e.restart(opts, stopServerByForce)
			}
			return e.restart(opts, stopServer)
		},
	})
	restart.Flags().BoolVar(&ifSafe, "if-safe", false, "restart only when nothing would be lost; otherwise leave the server running and exit 3")
	restart.Flags().BoolVar(&force, "force", false, "kill a server that doesn't answer within 10 s, or hangs as it stops")
	restart.Flags().BoolVar(&ifKept, "if-kept", false, "restart only when all unsaved text can be kept; otherwise leave the server running and exit 3")
	restart.MarkFlagsMutuallyExclusive("if-safe", "force", "if-kept")

	stop := &cobra.Command{
		Use:   "stop",
		Short: "Pause the chats, stop the server and wait until it has exited",
		Long: "The Nyte server first pauses its chats: no run starts, and each running run\n" +
			"pauses at once, or when its tool call ends, so a command is never cut off\n" +
			"halfway. After 10 s at most it stops, and hangs up its terminals.\n\n" +
			"When the server starts again, the runs pick up where they left off. A tool\n" +
			"call still going after 10 s, and a Claude Code, Codex or ACP chat, which\n" +
			"can't pause, are cut off first, and their runs go on from there. Terminal\n" +
			"commands end, except agents the server can resume, such as claude. Unsaved\n" +
			"text in open documents is there again when the server starts. If some of it\n" +
			"can't be kept, as on a full disk, the command names the files and exits 4.\n\n" +
			"With --if-kept, the server keeps running when it can't keep all that text,\n" +
			"as on a full disk. The command then names the documents and exits 3.\n\n" +
			"With --if-saved, a server with unsaved text in an open document keeps\n" +
			"running. The command then names the document and exits 3. It also exits 3\n" +
			"when the server is too old to tell. No other failure exits 3.",
		Args: noArgs,
		RunE: func(*cobra.Command, []string) error {
			switch {
			case ifSaved:
				return e.stop(stopServerIfSaved)
			case ifKept:
				return e.stop(stopServerIfKept)
			}
			return e.stop(stopServer)
		},
	}
	stop.Flags().BoolVar(&ifSaved, "if-saved", false, "stop only when no open document has unsaved text; otherwise leave the server running and exit 3")

	stop.Flags().BoolVar(&ifKept, "if-kept", false, "stop only when all unsaved text can be kept; otherwise leave the server running and exit 3")
	stop.MarkFlagsMutuallyExclusive("if-saved", "if-kept")

	return group("server", "Run, start, stop and inspect this machine's Nyte server",
		opts.flags(&cobra.Command{
			Use:     "run",
			Short:   "Run the server in the foreground until it gets SIGINT or SIGTERM",
			Args:    noArgs,
			Example: "  Run against a separate home:\n    nyte server run --home /tmp/nyte\n\n  Run your own engine beside it:\n    nyte server run --engine=false\n\n  Run the engine on an Electron app's Node:\n    nyte server run --node /Applications/Nyte.app/Contents/MacOS/Nyte",
			RunE:    func(*cobra.Command, []string) error { return e.run(opts) },
		}),
		opts.flags(&cobra.Command{
			Use:   "start",
			Short: "Start the server in the background and wait until it answers",
			Args:  noArgs,
			RunE:  func(*cobra.Command, []string) error { return e.start(opts) },
		}),
		stop,
		restart,
		status,
		renameCommand(e),
		pairCommand(e),
		devicesCommand(e),
		&cobra.Command{
			Use:   "schema",
			Short: "Print this build's API manifest as JSON Schema; needs no server",
			Args:  noArgs,
			RunE:  func(*cobra.Command, []string) error { return e.printJSON(app.Manifest()) },
		},
	)
}

func (e *env) run(opts *runOptions) error {
	if err := opts.resolveNode("run"); err != nil {
		return err
	}
	p, err := e.paths()
	if err != nil {
		return err
	}
	if err := os.MkdirAll(p.server, 0o700); err != nil {
		return err
	}

	info, err := os.Stat(p.log)
	logged := err == nil && stderrIs(info)
	signals := stopSignals
	var hangups chan os.Signal
	if logged {
		signals = []os.Signal{os.Interrupt, syscall.SIGTERM}
		hangups = make(chan os.Signal, 1)
		signal.Notify(hangups, syscall.SIGHUP)
		defer signal.Stop(hangups)
	}
	ctx, stop := stopOnSignal(signals...)
	defer stop()
	signal.Ignore(syscall.SIGPIPE)

	log := slog.New(slog.NewTextHandler(e.stderr, &slog.HandlerOptions{Level: opts.log.Level}))
	log.Info("nyte server is starting", "version", e.version, "pid", os.Getpid())
	build, err := thisBuild()
	if err != nil {
		return err
	}
	home, _ := os.UserHomeDir()
	_ = os.Unsetenv(terminals.TokenVariable)
	ownerenv.Read(func() {
		began := time.Now()
		resolveShellEnv(ctx, log, home)
		log.Info("read the login shell's environment", "took", time.Since(began))
	})
	defer func() {
		// The shell is ended with the server, not left behind it.
		stop()
		_ = ownerenv.Wait(context.Background())
	}()

	name := machine.Name()
	hostname := name + "-nyte"
	usual, _ := filepath.EvalSymlinks(filepath.Join(home, ".nyte"))
	if here, _ := filepath.EvalSymlinks(p.home); here != usual {
		apart := strings.TrimPrefix(strings.TrimPrefix(filepath.Base(here), "."), "nyte-")
		name, hostname = name+" ("+apart+")", hostname+"-"+apart
	}

	agents := agentenv.Env{Home: p.home, Bin: p.bin}
	began := time.Now()
	server, err := app.New(ctx, app.Options{
		Version:     e.version,
		Build:       build,
		Database:    p.database,
		Workspace:   p.workspace,
		Tailscale:   p.tailscale,
		Tailnet:     joinTailnet,
		Attachments: filepath.Join(p.server, "attachments"),
		Moves:       filepath.Join(p.server, "moves"),
		Secrets:     filepath.Join(p.server, "secrets"),
		Trees:       filepath.Join(p.server, "trees"),
		Profiles:    filepath.Join(p.server, "profiles"),
		Agents:      agents,
		Home:        home,
		Name:        name,
		Hostname:    dnsname.SanitizeHostname(hostname),
		Log:         log,
		Stop:        stop,
	})
	if err != nil {
		return err
	}
	log.Info("opened the store", "took", time.Since(began))

	ui, err := uiFolder()
	if err != nil {
		return errors.Join(err, server.Close())
	}
	server.Routes["GET /"] = webui.Handler(os.DirFS(ui))

	remote := connections.NewHandler(ctx, server.API, log, tailscale.Admit, server.Routes)
	if err = server.Tailscale.Serve(ctx, remote); err != nil {
		return errors.Join(err, server.Close())
	}
	log.Info("nyte server is running", "version", e.version, "build", build, "name", name, "owner", p.owner, "engine", p.engine)

	var engine, upkeep sync.WaitGroup
	if opts.engine {
		engine.Go(func() { superviseEngine(ctx, log, p, opts.node, agents, server.Trees) })
	}
	upkeep.Go(func() { server.Warm(ctx) })
	upkeep.Go(func() { server.Upkeep(ctx, log) })
	upkeep.Go(func() { server.Port(ctx, filepath.Join(p.home, "nyte.db"), log) })
	upkeep.Go(func() { server.KeepAwake(ctx, log) })
	upkeep.Go(func() { server.WatchMemory(ctx, log) })
	upkeep.Go(func() { serveProfiles(ctx, log, filepath.Join(p.server, "debug.sock")) })
	if logged {
		upkeep.Go(func() { keepLog(ctx, log, p.log, hangups) })
	}
	upkeep.Go(func() {
		if err := power.Watch(ctx, func() {
			log.Info("the machine is going to sleep; pausing the agents")
			if err := server.Pause(ctx); err != nil {
				log.Error("couldn't pause the agents", "error", err)
			}
		}, func() {
			log.Info("the machine woke; resuming the agents once the network is back")
			upkeep.Go(func() {
				if err := server.Wake(ctx, power.Online); err != nil {
					log.Error("couldn't resume the agents", "error", err)
				}
			})
		}); err != nil {
			log.Warn("the server can't tell when the machine sleeps; agents keep their runs through sleep", "error", err)
		}
	})

	err = connections.Serve(ctx, server.API, log,
		connections.Socket{Path: p.owner, Admit: connections.Owner, Routes: server.Routes},
		connections.Socket{Path: p.engine, Admit: connections.Engine},
	)
	stop()
	engine.Wait()
	upkeep.Wait()
	remote.Wait()
	log.Info("nyte server stopped")
	return errors.Join(err, server.Close())
}

var stopSignals = []os.Signal{os.Interrupt, syscall.SIGTERM, syscall.SIGHUP}

func stopOnSignal(stopping ...os.Signal) (ctx context.Context, stop context.CancelFunc) {
	ctx, stop = context.WithCancel(context.Background())
	signals := make(chan os.Signal, 1)
	signal.Notify(signals, stopping...)
	go func() {
		select {
		case <-signals:
		case <-ctx.Done():
		}
		signal.Stop(signals)
		stop()
	}()
	return ctx, stop
}

const (
	workerFile   = "nyte-agent.cjs"
	workerSource = "../packages/agent/src/main.ts"
	uiShipped    = "ui"
	uiSource     = "../apps/desktop/out/renderer"
)

func uiFolder() (string, error) {
	self, err := procinfo.Executable()
	if err != nil {
		return "", err
	}
	dir := filepath.Dir(self)
	shipped := filepath.Join(dir, uiShipped)
	if _, err := os.Stat(shipped); err == nil {
		return shipped, nil
	}
	return filepath.Join(dir, uiSource), nil
}

// joinTailnet waits for the owner's environment, whose proxy the node may need.
func joinTailnet(ctx context.Context, config tailnet.Config) (tailnet.Node, error) {
	if err := ownerenv.Wait(ctx); err != nil {
		return nil, err
	}
	return tsnode.Join(ctx, config)
}

func superviseEngine(ctx context.Context, log *slog.Logger, p paths, node string, agents agentenv.Env, trees *tree.Ledger) {
	if ownerenv.Wait(ctx) != nil {
		return
	}
	pause := time.Second
	resolve := func() (string, string, error) {
		self, err := procinfo.Executable()
		if err != nil {
			return "", "", err
		}
		dir := filepath.Dir(self)
		shipped, source := filepath.Join(dir, workerFile), filepath.Join(dir, workerSource)
		worker := shipped
		if _, err := os.Stat(shipped); err != nil {
			worker = source
			if _, err = os.Stat(source); err != nil {
				return "", "", fmt.Errorf("the engine is missing: it ships as %s, and a checkout has it at %s", shipped, source)
			}
		}
		if node != "" {
			return node, worker, nil
		}
		runs, err := exec.LookPath("node")
		if err != nil {
			return "", "", fmt.Errorf("the engine needs Node 24.23 or later, and no node is on the PATH (%s); name one with --node", os.Getenv("PATH"))
		}
		return runs, worker, nil
	}

	for ctx.Err() == nil {
		started := time.Now()
		if runs, worker, err := resolve(); err != nil {
			log.Error("the engine can't be started; trying again", "error", err, "after", pause)
		} else {
			lines := &logLines{log: log}
			exit, err := supervisor.Run(ctx, supervisor.Command{
				Path:   runs,
				Args:   []string{worker, p.engine},
				Dir:    p.home,
				Env:    append(agents.Vars(nil), "ELECTRON_RUN_AS_NODE=1"),
				Output: lines,
				Ledger: trees,
			})
			lines.flush()
			if ctx.Err() != nil {
				return
			}
			if time.Since(started) > time.Minute {
				pause = time.Second
			}
			log.Warn("the engine exited; starting it again", "code", exit.Code, "error", err, "after", pause)
		}
		select {
		case <-ctx.Done():
		case <-time.After(pause):
		}
		pause = min(2*pause, 30*time.Second)
	}
}

type logLines struct {
	log *slog.Logger
	buf []byte
}

func (l *logLines) Write(output []byte) (int, error) {
	l.buf = append(l.buf, output...)
	for {
		line, rest, ok := bytes.Cut(l.buf, []byte{'\n'})
		if !ok {
			break
		}
		l.log.Info("engine: " + strings.TrimRight(string(line), "\r"))
		l.buf = rest
	}
	if len(l.buf) == 0 {
		l.buf = nil
	}
	return len(output), nil
}

func (l *logLines) flush() {
	if len(l.buf) > 0 {
		l.log.Info("engine: " + strings.TrimRight(string(l.buf), "\r\n"))
		l.buf = nil
	}
}

func (e *env) start(opts *runOptions) error {
	if err := opts.resolveNode("start"); err != nil {
		return err
	}
	p, err := e.paths()
	if err != nil {
		return err
	}
	running, err := probe(p)
	switch {
	case notRunning(err):
	case err != nil:
		return err
	default:
		build, err := thisBuild()
		if err != nil {
			return err
		}
		if running.Build != build {
			e.warn("The Nyte server is already running, on a different build than this nyte",
				step{label: "Restart it on this build", argv: []string{"nyte", "server", "restart"}},
				row{"Home", p.home}, row{"Server build", printable(cmp.Or(running.Build, "unknown"))}, row{"This build", build},
			)
			return nil
		}
		e.note("The Nyte server is already running")
		return nil
	}

	e.note("Starting the Nyte server…")
	if err := startServer(p, opts); err != nil {
		return err
	}
	e.done("Started the Nyte server", row{"Home", p.home}, row{"Log", p.log})
	return nil
}

func (e *env) stop(stop func(paths) error) error {
	p, err := e.paths()
	if err != nil {
		return err
	}
	if err = stopRunning(p, stop); notRunning(err) {
		// A crash leaves the socket, and the app starts a server that crashed again.
		_ = os.Remove(p.owner)
		e.note("The Nyte server isn't running")
		return nil
	}
	if lost, ok := errors.AsType[lostTextError](err); ok {
		return lost.failure("Stopped the Nyte server")
	}
	if err != nil {
		return err
	}
	e.done("Stopped the Nyte server")
	return nil
}

func (e *env) restart(opts *runOptions, stop func(paths) error) error {
	if err := opts.resolveNode("restart"); err != nil {
		return err
	}
	p, err := e.paths()
	if err != nil {
		return err
	}
	e.note("Restarting the Nyte server…")

	receipt := "Restarted the Nyte server"
	if err = stopRunning(p, stop); notRunning(err) {
		receipt, err = "Started the Nyte server; it wasn't running", nil
	}
	lost, isLost := errors.AsType[lostTextError](err)
	if err != nil && !isLost {
		return err
	}
	if err := startServer(p, opts); err != nil {
		return lost.along(err)
	}
	if isLost {
		return lost.failure(receipt)
	}
	e.done(receipt, row{"Home", p.home}, row{"Log", p.log})
	return nil
}

func (e *env) status() error {
	p, err := e.paths()
	if err != nil {
		return err
	}
	build, err := thisBuild()
	if err != nil {
		return err
	}

	var (
		engine string
		state  = "running"
		memory *serverMemory
		why    string
	)
	running, err := find(p, probeWithin)
	switch failed, _ := errors.AsType[*failure](err); {
	case notRunning(err):
		state = "stopped"
	case err != nil:
		state, why = "unresponsive", err.Error()
		if failed != nil {
			why = failed.headline
		}
	default:
		engine, memory = reachEngine(p)
		if running.hangs() {
			state, why = "unresponsive", "It was asked to stop at "+running.StoppingAt.Local().Format(time.TimeOnly)+", and hangs"
		}
	}

	if e.json {
		type sockets struct {
			Owner  string `json:"owner"`
			Engine string `json:"engine"`
		}
		return e.printJSON(struct {
			State     string        `json:"state"`
			Name      string        `json:"name,omitzero"`
			Version   string        `json:"version"`
			Build     string        `json:"build"`
			ThisBuild string        `json:"this_build"`
			StartedAt time.Time     `json:"started_at,omitzero"`
			Stopping  time.Time     `json:"stopping_at,omitzero"`
			Engine    string        `json:"engine,omitzero"`
			Memory    *serverMemory `json:"memory,omitzero"`
			Home      string        `json:"home"`
			Sockets   sockets       `json:"sockets"`
		}{state, running.Name, running.Version, running.Build, build, running.StartedAt, running.StoppingAt, engine, memory, p.home, sockets{p.owner, p.engine}})
	}

	rows := []row{{"State", state}}
	if why != "" {
		rows = append(rows, row{"Reason", why})
	}
	if state == "running" {
		if !running.StoppingAt.IsZero() {
			rows = append(rows, row{"Stopping since", running.StoppingAt.Local().Format(time.TimeOnly)})
		}
		rows = append(rows, row{"Name", printable(running.Name)}, row{"Version", printable(running.Version)}, row{"Build", printable(cmp.Or(running.Build, "unknown"))}, row{"Engine", strings.ReplaceAll(engine, "_", " ")})
		if running.Build != build {
			rows = append(rows, row{"This build", build})
		}
		if memory != nil {
			rows = append(rows, memory.row())
		}
	}
	rows = append(rows, row{"Home", p.home}, row{"Owner socket", p.owner}, row{"Engine socket", p.engine})
	for _, r := range rows {
		if _, err := fmt.Fprint(e.stdout, formatRow(r)); err != nil {
			return err
		}
	}

	var next []step
	switch {
	case state == "stopped":
		next = []step{{label: "Start it", argv: []string{"nyte", "server", "start"}}}
	case state == "unresponsive":
		next = []step{
			{label: "See what it reported", argv: []string{"tail", "-n", "20", p.log}},
			{label: "End it and start again", argv: []string{"nyte", "server", "restart", "--force"}},
		}
	case running.Build != build:
		next = []step{{label: "Restart it on this build", argv: []string{"nyte", "server", "restart"}}}
	case engine == "not_connected":
		next = []step{{label: "See why the engine isn't there", argv: []string{"tail", "-n", "20", p.log}}}
	}
	for _, step := range next {
		_, _ = fmt.Fprint(e.stderr, e.next(step))
	}
	return nil
}

func reachEngine(p paths) (engine string, memory *serverMemory) {
	ctx, cancel := context.WithTimeout(context.Background(), probeWithin)
	defer cancel()

	engine = "not_connected"
	conn, err := client.Dial(ctx, p.owner)
	if err != nil {
		return engine, nil
	}
	defer func() { _ = conn.Close() }()
	var view struct {
		Connected bool `json:"connected"`
	}
	if conn.First(ctx, "models.watch", nil, &view) == nil && view.Connected {
		engine = "connected"
	}
	if held := new(serverMemory); conn.Call(ctx, "server.memory", nil, held) == nil {
		memory = held
	}
	return engine, memory
}

// find asks which server runs. One that has the home's database and no socket is
// starting or stopping, or hangs: it gets that long to answer or to end.
func find(p paths, within time.Duration) (serverInfo, error) {
	for deadline := time.Now().Add(within); ; time.Sleep(pollEvery) {
		running, err := ask(p, within)
		if !notRunning(err) || !store.InUse(p.database) {
			return running, err
		}
		if time.Now().After(deadline) {
			return running, &failure{
				reason:   "server_unreachable",
				headline: "The Nyte server has its database open but takes no connections",
				rows:     []row{{"Home", p.home}},
				next:     []step{{label: "End it and start again", argv: []string{"nyte", "server", "restart", "--force"}}},
			}
		}
	}
}

// stopRunning stops a server, also one that is just starting or already stopping.
func stopRunning(p paths, stop func(paths) error) error {
	err := stop(p)
	if notRunning(err) && store.InUse(p.database) {
		if _, err = find(p, endWithin); err == nil {
			err = stop(p)
		}
	}
	return err
}

func probe(p paths) (serverInfo, error) { return ask(p, probeWithin) }

func ask(p paths, within time.Duration) (serverInfo, error) {
	var running serverInfo
	result, err := call(context.Background(), p, "server.version", nil, within, nil)
	if err != nil {
		return running, err
	}
	err = json.Unmarshal(result, &running)
	return running, err
}

func startServer(p paths, opts *runOptions) error {
	if err := os.MkdirAll(p.server, 0o700); err != nil {
		return err
	}
	if info, err := os.Stat(p.log); err == nil && info.Size() > logLimit {
		_ = os.Rename(p.log, p.log+".1")
	}
	logFile, err := os.OpenFile(filepath.Clean(p.log), os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
	if err != nil {
		return err
	}
	defer func() { _ = logFile.Close() }()

	executable, err := procinfo.Executable()
	if err != nil {
		return err
	}
	args := []string{"server", "run", "--home", p.home, "--engine=" + strconv.FormatBool(opts.engine), "--log-level=" + opts.log.String()}
	if opts.node != "" {
		args = append(args, "--node", opts.node)
	}

	child := exec.CommandContext(context.Background(), executable, args...)
	child.Stdout, child.Stderr = logFile, logFile
	child.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
	if err := child.Start(); err != nil {
		return &failure{reason: "failed", headline: "Failed to start the Nyte server", rows: []row{{"Reason", err.Error()}}}
	}

	exited := make(chan struct{})
	go func() {
		_ = child.Wait()
		close(exited)
	}()

	deadline := time.NewTimer(startWithin)
	defer deadline.Stop()
	poll := time.NewTicker(pollEvery)
	defer poll.Stop()

	for {
		select {
		case <-exited:
			if !store.InUse(p.database) {
				return &failure{
					reason:   "failed",
					headline: "Couldn't start the Nyte server: it exited while starting",
					rows:     []row{{"Log", p.log}},
					next:     []step{{label: "See what it reported", argv: []string{"tail", "-n", "20", p.log}}},
				}
			}
			exited = nil
		case <-deadline.C:
			return &failure{
				reason:   reasonUnknown,
				headline: fmt.Sprintf("Couldn't confirm the Nyte server started within %s; it may still be starting", startWithin),
				rows:     []row{{"Log", p.log}},
				next:     []step{{label: "Check it", argv: []string{"nyte", "server", "status"}}},
			}
		case <-poll.C:
			if _, err := os.Stat(p.owner); err == nil {
				if _, err := probe(p); err == nil {
					return nil
				}
			}
		}
	}
}

// lostTextError is the files whose unsaved text a server that did stop couldn't keep.
type lostTextError []string

func (l lostTextError) Error() string { return "lost the unsaved text of " + strings.Join(l, ", ") }

func (l lostTextError) rows() []row {
	rows := make([]row, len(l))
	for i, file := range l {
		rows[i] = row{"Lost in", printable(file)}
	}
	return rows
}

func (l lostTextError) failure(did string) error {
	return &failure{reason: reasonLost, headline: did + ", but some unsaved text is lost", rows: l.rows()}
}

// along has a failure that came after the loss say it too.
func (l lostTextError) along(err error) error {
	if failed, ok := errors.AsType[*failure](err); ok {
		failed.rows = append(failed.rows, l.rows()...)
	}
	return err
}

func stopServer(p paths) error {
	result, err := call(context.Background(), p, "server.stop", nil, answerWithin, nil)
	if err != nil {
		return err
	}
	var stopped struct {
		Lost lostTextError `json:"lost"`
	}
	if err := json.Unmarshal(result, &stopped); err != nil {
		return err
	}
	if err := awaitStopped(p); err != nil || len(stopped.Lost) == 0 {
		return stopped.Lost.along(err)
	}
	return stopped.Lost
}

// stopServerByForce stops a server, and kills one that doesn't answer or doesn't
// get to its end. It takes the process from the lock on this home's database,
// and ends nothing unless that process has the lock open and runs a Nyte server.
func stopServerByForce(p paths) error {
	running, err := find(p, forceAfter)
	if notRunning(err) {
		return err
	}
	if err == nil && !running.hangs() {
		err = stopServer(p)
		if _, lost := errors.AsType[lostTextError](err); err == nil || lost {
			return err
		}
		if !store.InUse(p.database) {
			return nil
		}
		if refused, ok := errors.AsType[*failure](err); !ok || refused.refused != nil {
			return err
		}
	}

	pid, lock, err := store.Holder(p.database)
	if err != nil {
		return err
	}
	kept := func(why string) error {
		return &failure{
			reason:   "failed",
			headline: "Can't end the Nyte server that doesn't answer: " + why,
			rows:     []row{{"Home", p.home}, {"Lock", p.database + ".lock"}},
		}
	}
	switch {
	case lock == nil:
		return kept("nothing holds its database")
	case pid == 0:
		return kept("its lock doesn't name a process")
	}
	if has, err := procinfo.HasOpen(pid, lock); err != nil || !has {
		return kept(fmt.Sprintf("its lock names process %d, which doesn't hold it", pid))
	}
	if argv, err := procinfo.Argv(pid); err != nil || !runsServer(argv) {
		return kept(fmt.Sprintf("process %d, which holds its lock, isn't a Nyte server", pid))
	}
	if err := syscall.Kill(pid, syscall.SIGKILL); err != nil {
		return err
	}
	return awaitStopped(p)
}

func runsServer(argv []string) bool {
	if len(argv) == 0 {
		return false
	}
	command, _, err := newRoot(&env{}).Find(argv[1:])
	return err == nil && command.CommandPath() == "nyte server run"
}

func stopServerIfSafe(p paths) error {
	return stopServerUnless(p, "if_safe", failure{
		headline: "Can't restart the Nyte server without losing work, so it keeps running",
		next:     []step{{label: "To restart it anyway", argv: []string{"nyte", "server", "restart"}}},
	})
}

func stopServerIfSaved(p paths) error {
	return stopServerUnless(p, "if_saved", failure{
		headline: "An open document has unsaved text, so the Nyte server keeps running",
		next:     []step{{label: "To stop it anyway", argv: []string{"nyte", "server", "stop"}}},
	})
}

func stopServerIfKept(p paths) error {
	return stopServerUnless(p, "if_kept", failure{
		headline: "Can't keep all unsaved text, so the Nyte server keeps running",
		next:     []step{{label: "To stop it anyway", argv: []string{"nyte", "server", "stop"}}},
	})
}

func stopServerUnless(p paths, condition string, kept failure) error {
	_, err := call(context.Background(), p, "server.stop", map[string]bool{condition: true}, answerWithin, nil)
	if err == nil {
		return awaitStopped(p)
	}
	failed, ok := errors.AsType[*failure](err)
	if !ok {
		return err
	}
	kept.reason = reasonKept
	switch failed.reason {
	case string(api.CodeConflict):
		kept.rows = failed.rows
		return &kept
	case string(api.CodeBadRequest):
		kept.headline = "Can't tell what would be lost: the Nyte server is too old to say, so it keeps running"
		return &kept
	case reasonUnknown:
		return awaitStopped(p)
	}
	return err
}

func awaitStopped(p paths) error {
	for deadline := time.Now().Add(endWithin); time.Now().Before(deadline); time.Sleep(pollEvery) {
		if !store.InUse(p.database) {
			return nil
		}
	}
	return &failure{
		reason:   reasonUnknown,
		headline: "Couldn't confirm the Nyte server stopped within 15 s; it may still be finishing calls",
		next:     []step{{label: "Check it", argv: []string{"nyte", "server", "status"}}},
	}
}
