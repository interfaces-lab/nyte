package cli

import (
	"bytes"
	"cmp"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io"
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

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/app"
	"github.com/interfaces-lab/nyte/server/connections"
	"github.com/interfaces-lab/nyte/server/store"
	"github.com/interfaces-lab/nyte/server/supervisor"
	"github.com/interfaces-lab/nyte/server/tailscale"
)

type serverInfo struct {
	Version string `json:"version"`
	Build   string `json:"build"`
}

// runOptions are what a server is started with, beyond its home.
type runOptions struct {
	// engine says whether the server starts the engine itself.
	engine bool
}

func (o *runOptions) flags(cmd *cobra.Command) *cobra.Command {
	cmd.Flags().BoolVar(&o.engine, "engine", true, "start the engine with the server; --engine=false to run your own")

	return cmd
}

func serverCommand(e *env) *cobra.Command {
	opts := &runOptions{}
	status := &cobra.Command{
		Use:   "status",
		Short: "Show whether the server is running, and where",
		Args:  noArgs,
		RunE:  func(*cobra.Command, []string) error { return e.status() },
	}
	status.Flags().BoolVar(&e.json, "json", false, "print the status as JSON")

	return group("server", "Run, start, stop and inspect this machine's Nyte server",
		opts.flags(&cobra.Command{
			Use:     "run",
			Short:   "Run the server in the foreground until it gets SIGINT or SIGTERM",
			Args:    noArgs,
			Example: "  Run against a separate home:\n    nyte server run --home /tmp/nyte\n\n  Run your own engine beside it:\n    nyte server run --engine=false",
			RunE:    func(*cobra.Command, []string) error { return e.run(opts) },
		}),
		opts.flags(&cobra.Command{
			Use:   "start",
			Short: "Start the server in the background and wait until it answers",
			Args:  noArgs,
			RunE:  func(*cobra.Command, []string) error { return e.start(opts) },
		}),
		&cobra.Command{
			Use:   "stop",
			Short: "Stop the server and wait until it has exited",
			Args:  noArgs,
			RunE:  func(*cobra.Command, []string) error { return e.stop() },
		},
		opts.flags(&cobra.Command{
			Use:   "restart",
			Short: "Stop the server, then start this build and wait until it answers",
			Long:  "Restarting ends the runs in progress; each one fails as interrupted.",
			Args:  noArgs,
			RunE:  func(*cobra.Command, []string) error { return e.restart(opts) },
		}),
		status,
		pairCommand(e),
		devicesCommand(e),
		&cobra.Command{
			Use:   "schema",
			Short: "Print this build's API manifest as JSON Schema, without a running server",
			Args:  noArgs,
			RunE:  func(*cobra.Command, []string) error { return e.printJSON(app.Manifest()) },
		},
	)
}

func (e *env) run(opts *runOptions) error {
	p, err := e.paths()
	if err != nil {
		return err
	}

	if mkdirErr := os.MkdirAll(p.server, 0o700); mkdirErr != nil {
		return mkdirErr
	}

	ctx, stop := stopOnSignal()
	defer stop()

	log := slog.New(slog.NewTextHandler(e.stderr, nil))

	build, err := thisBuild()
	if err != nil {
		return err
	}

	// Without a home, the owner's own skills and context files are left out.
	home, _ := os.UserHomeDir()

	server, err := app.New(ctx, app.Options{Version: e.version, Build: build, Database: p.database, Workspace: p.workspace, Tailscale: p.tailscale, Attachments: filepath.Join(p.server, "attachments"), Home: home, Log: log, Stop: stop})
	if err != nil {
		return err
	}

	// The tailnet serves what the owner's socket serves, to the devices it
	// finds are the owner's.
	remote := connections.NewHandler(ctx, server.API, log, tailscale.Admit, server.Routes)

	if err = server.Tailscale.Serve(ctx, remote); err != nil {
		return errors.Join(err, server.Close())
	}

	log.Info("nyte server is running", "version", e.version, "build", build, "owner", p.owner, "engine", p.engine)

	var engine sync.WaitGroup

	if opts.engine {
		engine.Go(func() { superviseEngine(ctx, log, p) })
	}

	err = connections.Serve(ctx, server.API, log,
		connections.Socket{Path: p.owner, Admit: connections.Owner, Routes: server.Routes},
		connections.Socket{Path: p.engine, Admit: connections.Engine},
	)

	stop()
	engine.Wait()
	remote.Wait()

	log.Info("nyte server stopped")

	return errors.Join(err, server.Close())
}

// stopOnSignal is a context that ends with the first SIGINT or SIGTERM, or
// when stop is called. The server then drains its calls, and a second
// signal meanwhile ends the process at once, as the signal would without a
// handler.
func stopOnSignal() (ctx context.Context, stop context.CancelFunc) {
	ctx, stop = context.WithCancel(context.Background())
	signals := make(chan os.Signal, 1)
	signal.Notify(signals, os.Interrupt, syscall.SIGTERM)

	// The handler is let go before ctx ends, so a second signal is never
	// caught by it once anything has seen the stop.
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

// The worker is the TypeScript engine, packages/agent, which Node runs. It
// ships beside the server as one file; a server built in a checkout runs the
// sources from there.
const (
	workerFile   = "nyte-agent.cjs"
	workerSource = "../packages/agent/src/main.ts"
)

// superviseEngine keeps the worker running beside the server, under the
// supervisor so it can't outlive the server. Node, from the PATH, runs the
// worker found from where this program is, with the engine socket to connect
// to. A worker that exits, or can't be started, is started again after a
// pause that grows while it keeps failing.
func superviseEngine(ctx context.Context, log *slog.Logger, p paths) {
	pause := time.Second

	self, selfErr := os.Executable()
	if selfErr == nil {
		self, selfErr = filepath.EvalSymlinks(self)
	}

	for ctx.Err() == nil {
		started := time.Now()
		err := selfErr

		var worker, node string
		if err == nil {
			shipped := filepath.Join(filepath.Dir(self), workerFile)
			source := filepath.Join(filepath.Dir(self), workerSource)
			worker = shipped

			if _, missing := os.Stat(shipped); missing != nil {
				worker = source

				if _, missing = os.Stat(source); missing != nil {
					err = fmt.Errorf("the engine is missing: it ships as %s, and a checkout has it at %s", shipped, source)
				}
			}
		}

		if err == nil {
			var lookErr error

			node, lookErr = exec.LookPath("node")
			if lookErr != nil {
				err = fmt.Errorf("the engine needs Node 26.4 or later, and no node is on the PATH (%s)", os.Getenv("PATH"))
			}
		}

		if err != nil {
			log.Error("the engine can't be started; trying again", "error", err, "after", pause)
		} else {
			lines := &logLines{log: log}
			exit, runErr := supervisor.Run(ctx, supervisor.Command{Path: node, Args: []string{worker, p.engine}, Dir: p.home, Output: lines})
			lines.flush()

			if ctx.Err() != nil {
				return
			}

			log.Warn("the engine exited; starting it again", "code", exit.Code, "error", runErr, "after", pause)
		}

		if time.Since(started) > time.Minute {
			pause = time.Second
		}

		select {
		case <-ctx.Done():
		case <-time.After(pause):
		}

		pause = min(2*pause, 30*time.Second)
	}
}

// logLines buffers engine output and writes complete lines to the server log.
type logLines struct {
	log *slog.Logger
	buf []byte
}

func (l *logLines) Write(output []byte) (int, error) {
	l.buf = append(l.buf, output...)

	for {
		nl := bytes.IndexByte(l.buf, '\n')
		if nl < 0 {
			break
		}

		l.log.Info("engine: " + strings.TrimRight(string(l.buf[:nl]), "\r"))
		l.buf = l.buf[nl+1:]
	}

	if len(l.buf) == 0 {
		l.buf = l.buf[:0]
	}

	return len(output), nil
}

func (l *logLines) flush() {
	if len(l.buf) > 0 {
		l.log.Info("engine: " + strings.TrimRight(string(l.buf), "\r\n"))
		l.buf = l.buf[:0]
	}
}

func (e *env) start(opts *runOptions) error {
	p, err := e.paths()
	if err != nil {
		return err
	}

	build, err := thisBuild()
	if err != nil {
		return err
	}

	running, err := probe(p)

	switch {
	case notRunning(err):
	case err != nil:
		return err
	case running.Build != build:
		e.warn("The Nyte server is already running, on a different build than this nyte",
			step{label: "Restart it on this build", argv: []string{"nyte", "server", "restart"}},
			row{"Home", p.home}, row{"Server build", printable(cmp.Or(running.Build, "unknown"))}, row{"This build", build},
		)

		return nil
	default:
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

func (e *env) stop() error {
	p, err := e.paths()
	if err != nil {
		return err
	}

	err = stopServer(p)
	if notRunning(err) {
		e.note("The Nyte server isn't running")

		return nil
	}

	if err != nil {
		return err
	}

	e.done("Stopped the Nyte server")

	return nil
}

func (e *env) restart(opts *runOptions) error {
	p, err := e.paths()
	if err != nil {
		return err
	}

	e.note("Restarting the Nyte server…")

	receipt := "Restarted the Nyte server"

	err = stopServer(p)
	if notRunning(err) {
		receipt, err = "Started the Nyte server; it wasn't running", nil
	}

	if err != nil {
		return err
	}

	if err := startServer(p, opts); err != nil {
		return err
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

	state := "running"

	// A server that is there but doesn't answer is reported, not failed on:
	// saying so is what status is for.
	running, err := probe(p)

	switch {
	case notRunning(err):
		state = "stopped"
	case err != nil:
		state = "unresponsive"
	}

	if e.json {
		type sockets struct {
			Owner  string `json:"owner"`
			Engine string `json:"engine"`
		}

		return e.printJSON(struct {
			State     string  `json:"state"`
			Version   string  `json:"version"`
			Build     string  `json:"build"`
			ThisBuild string  `json:"this_build"`
			Home      string  `json:"home"`
			Sockets   sockets `json:"sockets"`
		}{state, running.Version, running.Build, build, p.home, sockets{p.owner, p.engine}})
	}

	rows := []row{{"State", state}}

	if state == "running" {
		rows = append(rows, row{"Version", printable(running.Version)}, row{"Build", printable(cmp.Or(running.Build, "unknown"))})
	}

	if state == "running" && running.Build != build {
		rows = append(rows, row{"This build", build})
	}

	rows = append(rows, row{"Home", p.home}, row{"Owner socket", p.owner}, row{"Engine socket", p.engine})

	for _, r := range rows {
		if _, err := fmt.Fprint(e.stdout, formatRow(r)); err != nil {
			return err
		}
	}

	switch {
	case state == "stopped":
		_, _ = fmt.Fprint(e.stderr, e.next(step{label: "Start it", argv: []string{"nyte", "server", "start"}}))
	case state == "unresponsive":
		_, _ = fmt.Fprint(e.stderr, e.next(step{label: "See what it reported", argv: []string{"tail", "-n", "20", p.log}}))
	case running.Build != build:
		_, _ = fmt.Fprint(e.stderr, e.next(step{label: "Restart it on this build", argv: []string{"nyte", "server", "restart"}}))
	}

	return nil
}

// probe asks the server which build it is, and gives it a moment to answer.
func probe(p paths) (serverInfo, error) {
	var running serverInfo

	result, err := call(context.Background(), p, "server.version", nil, probeWithin, nil)
	if err != nil {
		return running, err
	}

	err = json.Unmarshal(result, &running)

	return running, err
}

// startServer starts this build's server in the background and returns once
// it answers.
func startServer(p paths, opts *runOptions) error {
	if err := os.MkdirAll(p.server, 0o700); err != nil {
		return err
	}

	logFile, err := os.OpenFile(filepath.Clean(p.log), os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
	if err != nil {
		return err
	}

	defer func() { _ = logFile.Close() }()

	executable, err := os.Executable()
	if err != nil {
		return err
	}

	child := exec.CommandContext(context.Background(), executable, "server", "run", "--home", p.home, "--engine="+strconv.FormatBool(opts.engine))
	child.Stdout = logFile
	child.Stderr = logFile
	// A session of its own, so the server outlives the terminal that started it.
	child.SysProcAttr = &syscall.SysProcAttr{Setsid: true}

	if err := child.Start(); err != nil {
		return &failure{reason: "failed", exit: exitFailed, headline: "Failed to start the Nyte server", rows: []row{{"Reason", err.Error()}}}
	}

	exited := make(chan struct{})

	go func() {
		_ = child.Wait()

		close(exited)
	}()

	deadline := time.After(10 * time.Second)

	poll := time.NewTicker(50 * time.Millisecond)
	defer poll.Stop()

	for {
		select {
		case <-exited:
			// Another nyte server start can win the home between the probe and
			// here. Its server holds the store, so wait for that one to answer.
			if !store.InUse(p.database) {
				return &failure{
					reason:   "failed",
					exit:     exitFailed,
					headline: "Couldn't start the Nyte server: it exited while starting",
					rows:     []row{{"Log", p.log}},
					next:     []step{{label: "See what it reported", argv: []string{"tail", "-n", "20", p.log}}},
				}
			}

			exited = nil
		case <-deadline:
			return &failure{
				reason:   "unknown_outcome",
				exit:     exitFailed,
				headline: "Couldn't confirm the Nyte server started within 10 s; it may still be starting",
				rows:     []row{{"Log", p.log}},
				next:     []step{{label: "Check it", argv: []string{"nyte", "server", "status"}}},
			}
		case <-poll.C:
			if _, err := probe(p); err == nil {
				return nil
			}
		}
	}
}

// stopServer asks the server to stop and returns once it has. The server
// closes its sockets first and lets go of its store last, after its calls
// have finished. Only then has it stopped, and only then can another server
// start on this home.
func stopServer(p paths) error {
	_, err := call(context.Background(), p, "server.stop", nil, answerWithin, nil)
	if refused, ok := errors.AsType[*api.Error](err); ok {
		return refusal("server.stop", refused)
	}

	if err != nil {
		return err
	}

	deadline := time.Now().Add(15 * time.Second)

	for time.Now().Before(deadline) {
		if !store.InUse(p.database) {
			return nil
		}

		time.Sleep(50 * time.Millisecond)
	}

	return &failure{
		reason:   "unknown_outcome",
		exit:     exitFailed,
		headline: "Couldn't confirm the Nyte server stopped within 15 s; it may still be finishing calls",
		next:     []step{{label: "Check it", argv: []string{"nyte", "server", "status"}}},
	}
}

// thisBuild identifies this binary by its contents. A version can't do that:
// every build from source carries the same one, so a rebuilt nyte would look
// like the server that is already running.
func thisBuild() (string, error) {
	executable, err := os.Executable()
	if err != nil {
		return "", err
	}

	file, err := os.Open(filepath.Clean(executable))
	if err != nil {
		return "", err
	}

	defer func() { _ = file.Close() }()

	hash := sha256.New()

	if _, err := io.Copy(hash, file); err != nil {
		return "", err
	}

	return hex.EncodeToString(hash.Sum(nil))[:12], nil
}
