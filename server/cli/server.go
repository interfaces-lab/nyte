package cli

import (
	"cmp"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"github.com/spf13/cobra"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/app"
	"github.com/interfaces-lab/nyte/server/connections"
	"github.com/interfaces-lab/nyte/server/store"
)

const databaseFile = "nyte.db"

type serverInfo struct {
	Version string `json:"version"`
	Build   string `json:"build"`
}

func serverCommand(e *env) *cobra.Command {
	return group("server", "Run, start, stop and inspect this machine's Nyte server",
		&cobra.Command{
			Use:     "run",
			Short:   "Run the server in the foreground until it gets SIGINT or SIGTERM",
			Args:    noArgs,
			Example: "  Run against a separate home:\n    nyte server run --home /tmp/nyte",
			RunE:    func(*cobra.Command, []string) error { return e.run() },
		},
		&cobra.Command{
			Use:   "start",
			Short: "Start the server in the background and wait until it answers",
			Args:  noArgs,
			RunE:  func(*cobra.Command, []string) error { return e.start() },
		},
		&cobra.Command{
			Use:   "stop",
			Short: "Stop the server and wait until it has exited",
			Args:  noArgs,
			RunE:  func(*cobra.Command, []string) error { return e.stop() },
		},
		&cobra.Command{
			Use:   "restart",
			Short: "Stop the server, then start this build and wait until it answers",
			Long:  "Restarting ends the runs in progress; each one fails as interrupted.",
			Args:  noArgs,
			RunE:  func(*cobra.Command, []string) error { return e.restart() },
		},
		statusCommand(e),
		&cobra.Command{
			Use:   "schema",
			Short: "Print this build's API manifest as JSON Schema, without a running server",
			Args:  noArgs,
			RunE:  func(*cobra.Command, []string) error { return e.schema() },
		},
	)
}

func statusCommand(e *env) *cobra.Command {
	cmd := &cobra.Command{
		Use:   "status",
		Short: "Show whether the server is running, and where",
		Args:  noArgs,
		RunE:  func(*cobra.Command, []string) error { return e.status() },
	}

	cmd.Flags().BoolVar(&e.json, "json", false, "print the status as JSON")

	return cmd
}

func (e *env) run() error {
	dir, err := serverDir(e.home)
	if err != nil {
		return err
	}

	if mkdirErr := os.MkdirAll(dir, 0o700); mkdirErr != nil {
		return mkdirErr
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	log := slog.New(slog.NewTextHandler(e.stderr, nil))

	build, err := thisBuild()
	if err != nil {
		return err
	}

	server, err := app.New(ctx, app.Options{Version: e.version, Build: build, Database: filepath.Join(dir, databaseFile), Stop: stop})
	if err != nil {
		return err
	}

	owner := ownerSocket(dir)
	engine := engineSocket(dir)

	log.Info("nyte server is running", "version", e.version, "build", build, "owner", owner, "engine", engine)

	err = connections.Serve(ctx, server.API, log,
		connections.Socket{Path: owner, Caller: func(uint64) api.Caller { return api.Owner{Transport: api.TransportUnix} }},
		connections.Socket{Path: engine, Caller: func(connection uint64) api.Caller { return api.Engine{Connection: connection} }},
	)

	log.Info("nyte server stopped")

	return errors.Join(err, server.Close())
}

func (e *env) start() error {
	dir, err := serverDir(e.home)
	if err != nil {
		return err
	}

	build, err := thisBuild()
	if err != nil {
		return err
	}

	if running, found := runningServer(dir); found && running.Build != build {
		e.warn("The Nyte server is already running, on a different build than this nyte",
			step{label: "Restart it on this build", argv: []string{"nyte", "server", "restart"}},
			row{"Home", filepath.Dir(dir)}, row{"Server build", printable(cmp.Or(running.Build, "unknown"))}, row{"This build", build},
		)

		return nil
	} else if found {
		e.done("The Nyte server is already running", row{"Home", filepath.Dir(dir)})

		return nil
	}

	e.note("Starting the Nyte server…")

	logPath, err := startServer(dir)
	if err != nil {
		return err
	}

	e.done("Started the Nyte server", row{"Home", filepath.Dir(dir)}, row{"Log", logPath})

	return nil
}

func (e *env) stop() error {
	dir, err := serverDir(e.home)
	if err != nil {
		return err
	}

	stopped, err := stopServer(dir)
	if err != nil {
		return err
	}

	if !stopped {
		e.note("The Nyte server isn't running")

		return nil
	}

	e.done("Stopped the Nyte server")

	return nil
}

func (e *env) restart() error {
	dir, err := serverDir(e.home)
	if err != nil {
		return err
	}

	e.note("Restarting the Nyte server…")

	stopped, err := stopServer(dir)
	if err != nil {
		return err
	}

	logPath, err := startServer(dir)
	if err != nil {
		return err
	}

	receipt := "Restarted the Nyte server"

	if !stopped {
		receipt = "Started the Nyte server; it wasn't running"
	}

	e.done(receipt, row{"Home", filepath.Dir(dir)}, row{"Log", logPath})

	return nil
}

func (e *env) status() error {
	dir, err := serverDir(e.home)
	if err != nil {
		return err
	}

	build, err := thisBuild()
	if err != nil {
		return err
	}

	state := "stopped"

	running, found := runningServer(dir)
	if found {
		state = "running"
	}

	if e.json {
		return e.printJSON(map[string]any{
			"state":      state,
			"version":    running.Version,
			"build":      running.Build,
			"this_build": build,
			"home":       filepath.Dir(dir),
			"sockets":    map[string]string{"owner": ownerSocket(dir), "engine": engineSocket(dir)},
		})
	}

	rows := []row{{"State", state}}

	if found {
		rows = append(rows, row{"Version", printable(running.Version)}, row{"Build", printable(cmp.Or(running.Build, "unknown"))})
	}

	if found && running.Build != build {
		rows = append(rows, row{"This build", build})
	}

	rows = append(rows, row{"Home", filepath.Dir(dir)}, row{"Owner socket", ownerSocket(dir)}, row{"Engine socket", engineSocket(dir)})

	for _, r := range rows {
		if _, err := fmt.Fprint(e.stdout, formatRow(r)); err != nil {
			return err
		}
	}

	switch {
	case !found:
		_, _ = fmt.Fprint(e.stderr, e.next(step{label: "Start it", argv: []string{"nyte", "server", "start"}}))
	case running.Build != build:
		_, _ = fmt.Fprint(e.stderr, e.next(step{label: "Restart it on this build", argv: []string{"nyte", "server", "restart"}}))
	}

	return nil
}

func runningServer(dir string) (serverInfo, bool) {
	var running serverInfo

	result, refused, err := call(context.Background(), dir, "server.version", nil, discardEvent)
	if err != nil || refused != nil {
		return serverInfo{}, false
	}

	if err := json.Unmarshal(result, &running); err != nil {
		return serverInfo{}, false
	}

	return running, true
}

func startServer(dir string) (string, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", err
	}

	logPath := filepath.Join(dir, "server.log")

	logFile, err := os.OpenFile(filepath.Clean(logPath), os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
	if err != nil {
		return "", err
	}

	defer func() { _ = logFile.Close() }()

	executable, err := os.Executable()
	if err != nil {
		return "", err
	}

	child := exec.CommandContext(context.Background(), executable, "server", "run", "--home", filepath.Dir(dir))
	child.Stdout = logFile
	child.Stderr = logFile
	child.SysProcAttr = detached()

	if err := child.Start(); err != nil {
		return "", &failure{reason: "failed", exit: exitFailed, headline: "Failed to start the Nyte server", rows: []row{{"Reason", err.Error()}}}
	}

	exited := make(chan struct{})

	go func() {
		_ = child.Wait()

		close(exited)
	}()

	deadline := time.After(10 * time.Second)

	for {
		select {
		case <-exited:
			return "", &failure{
				reason:   "failed",
				exit:     exitFailed,
				headline: "Couldn't start the Nyte server: it exited while starting",
				rows:     []row{{"Log", logPath}},
				next:     []step{{label: "See what it reported", argv: []string{"tail", "-n", "20", logPath}}},
			}
		case <-deadline:
			return "", &failure{
				reason:   "unknown_outcome",
				exit:     exitFailed,
				headline: "Couldn't confirm the Nyte server started within 10 s; it may still be starting",
				rows:     []row{{"Log", logPath}},
				next:     []step{{label: "Check it", argv: []string{"nyte", "server", "status"}}},
			}
		case <-time.After(50 * time.Millisecond):
			if _, err := fetchManifest(context.Background(), dir); err == nil {
				return logPath, nil
			}
		}
	}
}

func stopServer(dir string) (bool, error) {
	_, refused, err := call(context.Background(), dir, "server.stop", nil, discardEvent)
	if _, notRunning := errors.AsType[*failure](err); notRunning {
		return false, nil
	}

	if refused != nil {
		return false, &failure{reason: "failed", exit: exitFailed, headline: "The Nyte server refused to stop", rows: []row{{"Server reported", printable(refused.Message)}}}
	}

	deadline := time.Now().Add(15 * time.Second)

	// The server closes its sockets first and lets go of its store last, after
	// its calls have finished. Only then has it stopped, and only then can
	// another server start on this home.
	for time.Now().Before(deadline) {
		if _, err := fetchManifest(context.Background(), dir); err != nil && !store.InUse(filepath.Join(dir, databaseFile)) {
			return true, nil
		}

		time.Sleep(50 * time.Millisecond)
	}

	return false, &failure{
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

func discardEvent(jsontext.Value) error {
	return nil
}

func (e *env) schema() error {
	dir, err := os.MkdirTemp("", "nyte-schema")
	if err != nil {
		return err
	}

	defer func() { _ = os.RemoveAll(dir) }()

	server, err := app.New(context.Background(), app.Options{Version: e.version, Database: filepath.Join(dir, databaseFile), Stop: func() {}})
	if err != nil {
		return err
	}

	encoded, err := json.Marshal(server.API.Manifest())
	if err != nil {
		return errors.Join(err, server.Close())
	}

	return errors.Join(e.printJSON(jsontext.Value(encoded)), server.Close())
}

func (e *env) printJSON(value any) error {
	options := []json.Options{}

	if isTerminal(e.stdout) {
		options = append(options, jsontext.WithIndent("  "))
	}

	if err := json.MarshalWrite(e.stdout, value, options...); err != nil {
		return err
	}

	_, err := fmt.Fprintln(e.stdout)

	return err
}
