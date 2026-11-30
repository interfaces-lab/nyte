package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"github.com/interfaces-lab/nyte/server/blocks/agent"
	"github.com/interfaces-lab/nyte/server/blocks/plugin"
	"github.com/interfaces-lab/nyte/server/blocks/terminal"
	"github.com/interfaces-lab/nyte/server/internal/control"
	"github.com/interfaces-lab/nyte/server/internal/data"
	"github.com/interfaces-lab/nyte/server/internal/registry"
	"github.com/interfaces-lab/nyte/server/internal/runtime"
	"github.com/interfaces-lab/nyte/server/internal/session"
	"github.com/interfaces-lab/nyte/server/internal/store"
	"github.com/interfaces-lab/nyte/server/internal/tailscale"
	"github.com/interfaces-lab/nyte/server/proto"
)

const (
	shutdownLimit   = 10 * time.Second
	maxAuthKeyBytes = 4096
)

type serverFlags struct {
	state          string
	socket         string
	listen         string
	runtime        string
	runtimeArgs    []string
	plugins        []string
	tailscale      bool
	tsHostname     string
	tsAllowMembers bool
	tsControlURL   string
	tsAuthKey      string
	tsTags         []string
}

func runServer(args []string, stderr io.Writer) error {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	return runServerContext(ctx, args, stderr)
}

func runServerContext(ctx context.Context, args []string, stderr io.Writer) error {
	tailscale.ClearCredentialEnv()
	flags, err := parseServerFlags(args, stderr)
	if err != nil {
		return err
	}
	if mkdirErr := os.MkdirAll(flags.state, 0o700); mkdirErr != nil {
		return fmt.Errorf("create state directory: %w", mkdirErr)
	}

	logFile, err := openLog(filepath.Join(flags.state, "server.log"))
	if err != nil {
		return err
	}
	defer func() { _ = logFile.Close() }()

	log := slog.New(slog.NewTextHandler(io.MultiWriter(stderr, logFile), nil))
	st, err := store.Open(ctx, filepath.Join(flags.state, "nyte.db"))
	if err != nil {
		return err
	}
	defer func() { _ = st.Close() }()

	reg := registry.New()
	processes, err := registerCreators(ctx, reg, flags, log)
	defer func() {
		for _, p := range processes {
			_ = p.Close()
		}
	}()
	if err != nil {
		return err
	}

	sessions := session.New(reg, st, log)
	if restoreErr := sessions.Restore(ctx); restoreErr != nil {
		return restoreErr
	}
	tickets := data.NewTickets()
	mux := http.NewServeMux()
	ts := tailscale.NewController(ctx, flags.state, mux, log)
	defer ts.Close()
	options := control.Options{Sessions: sessions, Registry: reg, Tickets: tickets, Tailscale: ts, Version: version, Log: log}
	if flags.runtime != "" {
		kernel, launchErr := runtime.Launch(ctx, log, runtime.ServerInfo{Version: version}, flags.runtime, flags.runtimeArgs...)
		if launchErr != nil {
			return launchErr
		}
		defer func() { _ = kernel.Close() }()
		options.Runtime = kernel
		log.Info("runtime ready", "operations", len(kernel.Operations()))
	}
	mux.Handle(proto.ControlPath, control.NewServer(options))
	mux.Handle(proto.DataPath, data.NewServer(ctx, tickets, log))

	if flags.tailscale {
		if _, tsErr := ts.Enable(proto.TailscaleEnableParams{
			Hostname:            flags.tsHostname,
			AllowTailnetMembers: flags.tsAllowMembers,
			Tags:                flags.tsTags,
			ControlURL:          flags.tsControlURL,
		}, flags.tsAuthKey); tsErr != nil {
			return tsErr
		}
	} else if tsErr := ts.Restore(); tsErr != nil {
		log.Warn("restore tailscale failed", "err", tsErr)
	}

	listener, err := listen(ctx, flags)
	if err != nil {
		return err
	}
	httpServer := &http.Server{Handler: mux, ReadHeaderTimeout: 10 * time.Second}
	served := make(chan error, 1)
	go func() { served <- httpServer.Serve(listener) }()
	log.Info("nyte server listening", "address", listener.Addr().String(), "version", version)

	select {
	case err = <-served:
	case <-ctx.Done():
	}
	shutdownCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), shutdownLimit)
	defer cancel()
	sessions.Close(shutdownCtx)
	_ = httpServer.Shutdown(shutdownCtx)
	if errors.Is(err, http.ErrServerClosed) {
		return nil
	}
	return err
}

func parseServerFlags(args []string, stderr io.Writer) (serverFlags, error) {
	var flags serverFlags
	set := flag.NewFlagSet("nyte server", flag.ContinueOnError)
	set.SetOutput(stderr)
	set.StringVar(&flags.state, "state", defaultStateDir(), "directory for the database and default socket")
	set.StringVar(&flags.socket, "socket", "", "Unix socket path (default <state>/nyte.sock)")
	set.StringVar(&flags.listen, "listen", "", "loopback TCP address, such as 127.0.0.1:7420, instead of a socket")
	set.StringVar(&flags.runtime, "runtime", "", "executable that runs the Nyte kernel over the runtime IPC")
	set.Func("runtime-arg", "argument for --runtime (repeatable)", func(arg string) error {
		flags.runtimeArgs = append(flags.runtimeArgs, arg)
		return nil
	})
	set.Func("plugin", "plugin executable to launch as a block creator (repeatable)", func(path string) error {
		flags.plugins = append(flags.plugins, path)
		return nil
	})
	set.BoolVar(&flags.tailscale, "tailscale", false, "enable embedded Tailscale (tsnet) HTTPS serving")
	set.StringVar(&flags.tsHostname, "tailscale-hostname", "", "Tailscale node hostname (default nyte)")
	set.BoolVar(&flags.tsAllowMembers, "tailscale-allow-members", false, "allow any tailnet member (default owner-only)")
	set.StringVar(&flags.tsControlURL, "tailscale-control-url", "", "optional alternate Tailscale control URL (e.g. Headscale)")
	set.Func("tailscale-auth-key-file", "file containing a Tailscale auth key for headless enrollment", func(path string) error {
		key, err := readAuthKey(path)
		flags.tsAuthKey = key
		return err
	})
	set.Func("tailscale-tag", "advertise a Tailscale ACL tag such as tag:server (repeatable)", func(tag string) error {
		flags.tsTags = append(flags.tsTags, tag)
		return nil
	})
	if err := set.Parse(args); err != nil {
		return flags, err
	}
	if err := expandExecutableFlags(&flags); err != nil {
		return flags, err
	}
	if flags.socket != "" && flags.listen != "" {
		return flags, errors.New("use --socket or --listen, not both")
	}
	if flags.listen != "" {
		return flags, checkLoopback(flags.listen)
	}
	if flags.socket == "" && flags.listen == "" {
		flags.socket = filepath.Join(flags.state, "nyte.sock")
	}
	return flags, nil
}

func readAuthKey(path string) (string, error) {
	raw, err := os.ReadFile(path) //nolint:gosec // the operator names this file on the command line
	if err != nil {
		return "", err
	}
	if len(raw) > maxAuthKeyBytes {
		return "", fmt.Errorf("file is over %d bytes", maxAuthKeyBytes)
	}
	key := strings.TrimSpace(string(raw))
	if key == "" {
		return "", errors.New("file is empty")
	}
	return key, nil
}

// registerCreators registers the built-in creators and launches plugins. It
// returns every process it started, even on error, so the caller can end them.
func registerCreators(ctx context.Context, reg *registry.Registry, flags serverFlags, log *slog.Logger) ([]*plugin.Process, error) {
	var processes []*plugin.Process
	if err := reg.Register(terminal.Creator{}); err != nil {
		return processes, err
	}
	if err := reg.Register(agent.Creator{}); err != nil {
		return processes, err
	}
	for _, path := range flags.plugins {
		p, err := plugin.Launch(ctx, log, path)
		if err != nil {
			return processes, err
		}
		processes = append(processes, p)
		if err := reg.Register(p); err != nil {
			return processes, err
		}
	}
	return processes, nil
}

// checkLoopback refuses any address another machine could reach: the server
// has no authentication of its own yet.
func checkLoopback(address string) error {
	host, _, err := net.SplitHostPort(address)
	if err != nil {
		return fmt.Errorf("--listen: %w", err)
	}
	if ip := net.ParseIP(host); host != "localhost" && (ip == nil || !ip.IsLoopback()) {
		return fmt.Errorf("--listen %s: only loopback addresses are allowed", address)
	}
	return nil
}

// listen binds the Unix socket, readable only by this user, or the loopback
// TCP address parseServerFlags checked.
func listen(ctx context.Context, flags serverFlags) (net.Listener, error) {
	var lc net.ListenConfig
	if flags.listen != "" {
		return lc.Listen(ctx, "tcp", flags.listen)
	}
	if err := os.MkdirAll(filepath.Dir(flags.socket), 0o700); err != nil {
		return nil, fmt.Errorf("create socket directory: %w", err)
	}
	if err := removeStaleSocket(ctx, flags.socket); err != nil {
		return nil, err
	}
	listener, err := lc.Listen(ctx, "unix", flags.socket)
	if err != nil {
		return nil, err
	}
	if err := os.Chmod(flags.socket, 0o600); err != nil {
		return nil, errors.Join(err, listener.Close())
	}
	return listener, nil
}

// removeStaleSocket deletes a socket file no server answers on, and refuses
// to start beside a running server.
func removeStaleSocket(ctx context.Context, path string) error {
	if _, err := os.Lstat(path); errors.Is(err, os.ErrNotExist) {
		return nil
	}
	var dialer net.Dialer
	conn, err := dialer.DialContext(ctx, "unix", path)
	if err == nil {
		_ = conn.Close()
		return fmt.Errorf("a server is already listening on %s", path)
	}
	return os.Remove(path)
}

func defaultStateDir() string {
	if home := os.Getenv("NYTE_HOME"); home != "" {
		return filepath.Join(home, "server")
	}
	home, err := os.UserHomeDir()
	if err != nil || strings.TrimSpace(home) == "" {
		return filepath.Join(os.TempDir(), "nyte-server")
	}
	return filepath.Join(home, ".nyte", "server")
}

// expandExecutableFlags resolves "@exe/<rel>" paths against the directory of
// the running binary, so static launchd plists inside an app bundle can point
// to sibling resources without hardcoding the install location.
func expandExecutableFlags(flags *serverFlags) error {
	needsExe := strings.HasPrefix(flags.runtime, "@exe/")
	for _, arg := range flags.runtimeArgs {
		if strings.HasPrefix(arg, "@exe/") {
			needsExe = true
		}
	}
	for _, p := range flags.plugins {
		if strings.HasPrefix(p, "@exe/") {
			needsExe = true
		}
	}
	if !needsExe {
		return nil
	}
	exe, err := os.Executable()
	if err != nil {
		return fmt.Errorf("resolve executable path: %w", err)
	}
	if resolved, err := filepath.EvalSymlinks(exe); err == nil {
		exe = resolved
	}
	dir := filepath.Dir(exe)
	expand := func(v string) string {
		if rel, ok := strings.CutPrefix(v, "@exe/"); ok {
			return filepath.Join(dir, rel)
		}
		return v
	}
	flags.runtime = expand(flags.runtime)
	for i, arg := range flags.runtimeArgs {
		flags.runtimeArgs[i] = expand(arg)
	}
	for i, p := range flags.plugins {
		flags.plugins[i] = expand(p)
	}
	return nil
}

// maxLogBytes is where openLog starts a fresh log, keeping one previous file.
const maxLogBytes = 10 << 20

// openLog appends to path, so a server launchd runs without a terminal still
// leaves a log. A log past maxLogBytes moves to path.1 first.
func openLog(path string) (*os.File, error) {
	if info, err := os.Stat(path); err == nil && info.Size() > maxLogBytes {
		_ = os.Rename(path, path+".1")
	}
	f, err := os.OpenFile(path, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
	if err != nil {
		return nil, fmt.Errorf("open server log: %w", err)
	}
	return f, nil
}
