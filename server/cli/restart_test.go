package cli_test

import (
	"context"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync/atomic"
	"syscall"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/connections"
	"github.com/interfaces-lab/nyte/server/store"
)

type stopParams struct {
	api.Object
	IfSafe bool `json:"if_safe,omitzero"`
}

type standIn struct {
	home    string
	drop    func()
	release func()
}

func serveOnly(t *testing.T, methods ...func(*standIn) api.Method) *standIn {
	t.Helper()

	s := &standIn{home: shortHome(t, "nr-")}
	folder := filepath.Join(s.home, "server")
	if err := os.MkdirAll(folder, 0o700); err != nil {
		t.Fatal(err)
	}

	lock, err := os.Create(filepath.Join(folder, "nyte.db.lock"))
	if err != nil {
		t.Fatal(err)
	}
	if err := syscall.Flock(int(lock.Fd()), syscall.LOCK_EX); err != nil {
		t.Fatal(err)
	}
	s.release = func() { _ = lock.Close() }

	var listening net.ListenConfig
	listener, err := listening.Listen(t.Context(), "unix", filepath.Join(folder, "nyte.sock"))
	if err != nil {
		t.Fatal(err)
	}
	upgraded := make(chan net.Conn, 8)
	s.drop = func() {
		_ = listener.Close()
		for {
			select {
			case conn := <-upgraded:
				_ = conn.Close()
			default:
				return
			}
		}
	}

	served := make([]api.Method, len(methods))
	for i, method := range methods {
		served[i] = method(s)
	}
	ctx, stop := context.WithCancel(context.Background())
	admit := func(*http.Request, uint64) (api.Caller, error) { return api.Owner{}, nil }
	handler := connections.NewHandler(ctx, api.NewRegistry(served...), slog.New(slog.DiscardHandler), admit, nil)
	server := &http.Server{
		Handler:           handler,
		ReadHeaderTimeout: 5 * time.Second,
		ConnState: func(conn net.Conn, state http.ConnState) {
			if state == http.StateHijacked {
				upgraded <- conn
			}
		},
	}
	go func() { _ = server.Serve(listener) }()
	t.Cleanup(func() {
		stop()
		s.drop()
		_ = server.Close()
		handler.Wait()
		s.release()
	})

	return s
}

func stopOnExit(t *testing.T, home string) {
	t.Helper()
	t.Cleanup(func() {
		if _, stderr, code := runNyte(t, home, "server", "stop"); code != 0 {
			t.Errorf("nyte server stop = exit %d, %q", code, stderr)
		}
	})
}

func TestRestartIfSafeLeavesAServerThatRefusesRunningAndExitsThree(t *testing.T) {
	t.Parallel()

	const lost = "Stopping now would end pnpm dev."

	for name, c := range map[string]struct {
		method func(stops, unsafe *atomic.Int32) api.Method
		says   string
		stops  int32
	}{
		"work would be lost": {func(stops, unsafe *atomic.Int32) api.Method {
			return api.Define("server.stop", "Stop.", func(_ context.Context, _ api.Owner, p stopParams) (api.None, error) {
				stops.Add(1)
				if !p.IfSafe {
					unsafe.Add(1)
				}
				return api.None{}, &api.Error{Code: api.CodeConflict, Message: lost}
			})
		}, lost, 1},
		"too old to tell": {func(stops, unsafe *atomic.Int32) api.Method {
			return api.Define("server.stop", "Stop.", func(context.Context, api.Owner, api.None) (api.None, error) {
				stops.Add(1)
				unsafe.Add(1)
				return api.None{}, nil
			})
		}, "too old", 0},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			var stops, unsafe atomic.Int32
			s := serveOnly(t, func(*standIn) api.Method { return c.method(&stops, &unsafe) })

			stdout, stderr, code := runNyte(t, s.home, "server", "restart", "--if-safe", "--engine=false")
			if code != 3 || stdout != "" || !strings.Contains(stderr, c.says) || !strings.Contains(stderr, "keeps running") {
				t.Errorf("nyte server restart --if-safe = exit %d, stdout=%q stderr=%q; want exit 3 saying %q", code, stdout, stderr, c.says)
			}
			if stops.Load() != c.stops || unsafe.Load() != 0 {
				t.Errorf("the server took %d stops, %d of them without if_safe; want %d and none", stops.Load(), unsafe.Load(), c.stops)
			}
			if _, err := os.Stat(filepath.Join(s.home, "server", "server.log")); err == nil {
				t.Error("a second server was started beside the one that refused")
			}
		})
	}
}

func TestRestartIfSafeStartsOnceTheStoreIsFreeEvenWhenTheAnswerIsLost(t *testing.T) {
	t.Parallel()

	for name, dropped := range map[string]bool{"answered": false, "connection dropped": true} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			var stops, unsafe atomic.Int32
			var released atomic.Bool
			s := serveOnly(t, func(s *standIn) api.Method {
				return api.Define("server.stop", "Stop.", func(_ context.Context, _ api.Owner, p stopParams) (api.None, error) {
					stops.Add(1)
					if !p.IfSafe {
						unsafe.Add(1)
					}
					if dropped {
						s.drop()
					}
					time.AfterFunc(300*time.Millisecond, func() {
						s.drop()
						released.Store(true)
						s.release()
					})
					return api.None{}, nil
				})
			})

			_, stderr, code := runNyte(t, s.home, "server", "restart", "--if-safe", "--engine=false")
			if code != 0 || !strings.Contains(stderr, "Restarted the Nyte server") || !released.Load() {
				t.Fatalf("nyte server restart --if-safe = exit %d, %q, store released: %v; want a restart once the store is free", code, stderr, released.Load())
			}
			stopOnExit(t, s.home)
			if stops.Load() != 1 || unsafe.Load() != 0 {
				t.Errorf("the server took %d stops, %d of them without if_safe; want one, with it", stops.Load(), unsafe.Load())
			}
			if log, err := os.ReadFile(filepath.Join(s.home, "server", "server.log")); err != nil || strings.Contains(string(log), "another nyte server") {
				t.Errorf("a server was started while the store was still held (%v):\n%s", err, log)
			}
		})
	}
}

func TestRestartIfSafeStartsAServerWhenNoneRuns(t *testing.T) {
	t.Parallel()

	home := shortHome(t, "nr-")
	_, stderr, code := runNyte(t, home, "server", "restart", "--if-safe", "--engine=false")
	if code != 0 || !strings.Contains(stderr, "it wasn't running") {
		t.Fatalf("nyte server restart --if-safe with no server = exit %d, %q", code, stderr)
	}
	stopOnExit(t, home)
}

func TestRestartByForceKnowsAServerWhereverItsOptionsStandAndHoweverItsHomeIsWritten(t *testing.T) {
	t.Parallel()

	for _, c := range []struct {
		name string
		args func(home string) []string
	}{
		{"home after server", func(home string) []string { return []string{"server", "--home", home, "run", "--engine=false"} }},
		{"home before server", func(home string) []string { return []string{"--home", home, "server", "run", "--engine=false"} }},
		{"home with an equals sign", func(home string) []string { return []string{"server", "--home=" + home, "run", "--engine=false"} }},
	} {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			home, link := shortHome(t, "nk-"), filepath.Join(shortHome(t, "nk-"), "home")
			if err := os.Symlink(home, link); err != nil {
				t.Fatal(err)
			}
			ended := listens(t, home, exec.CommandContext(context.WithoutCancel(t.Context()), nyte, c.args(home)...))
			suspendServer(t, home)

			if _, stderr, code := runNyte(t, link, "server", "restart", "--force", "--engine=false"); code != 0 {
				t.Fatalf("nyte server restart --force = exit %d, %q", code, stderr)
			}
			stopOnExit(t, home)
			select {
			case <-ended:
			case <-time.After(5 * time.Second):
				t.Error("the server that didn't answer still runs")
			}
		})
	}
}

func TestRestartByForceLeavesTheServerOfAnotherFolderWithTheSameRelativeHome(t *testing.T) {
	t.Parallel()

	in := func(folder string, args ...string) (stderr string, err error) {
		cmd := exec.CommandContext(context.WithoutCancel(t.Context()), nyte, append(args, "--home", "h", "--engine=false")...)
		cmd.Dir = folder
		var out strings.Builder
		cmd.Stderr = &out
		err = cmd.Run()
		return out.String(), err
	}

	// The process list has the newest first on one system and last on another.
	folders := []string{shortHome(t, "nk-"), shortHome(t, "nk-"), shortHome(t, "nk-")}
	pids := make([]int, len(folders))
	for i, folder := range folders {
		if stderr, err := in(folder, "server", "start"); err != nil {
			t.Fatalf("nyte server start = %v, %q", err, stderr)
		}
		stopOnExit(t, filepath.Join(folder, "h"))
		pids[i] = serverPID(t, filepath.Join(folder, "h"))
	}
	suspendServer(t, filepath.Join(folders[1], "h"))

	if stderr, err := in(folders[1], "server", "restart", "--force"); err != nil {
		t.Errorf("nyte server restart --force = %v, %q", err, stderr)
	}
	for i, folder := range folders {
		if ended := syscall.Kill(pids[i], 0) != nil; ended != (i == 1) {
			t.Errorf("the server of folder %d ended: %t; only that of folder 1 should have", i, ended)
		}
		if _, err := os.Stat(filepath.Join(folder, "h", "server", "nyte.sock")); err != nil {
			t.Error(err)
		}
	}
}

func TestRestartByForceEndsNothingWhenTheLockDoesNotLeadToThisHomesServer(t *testing.T) {
	t.Parallel()

	elsewhere := shortHome(t, "nk-")
	startBackground(t, elsewhere)
	other := serverPID(t, elsewhere)
	stranger := func(t *testing.T, has ...*os.File) (pid int) {
		t.Helper()

		cmd := exec.CommandContext(t.Context(), "sleep", "120")
		cmd.ExtraFiles = has
		if err := cmd.Start(); err != nil {
			t.Fatal(err)
		}
		gone := make(chan struct{})
		go func() {
			defer close(gone)
			_ = cmd.Wait()
		}()
		t.Cleanup(func() {
			select {
			case <-gone:
				t.Error("another program was ended")
			default:
				_ = cmd.Process.Kill()
				<-gone
			}
		})

		return cmd.Process.Pid
	}

	t.Cleanup(func() {
		if err := syscall.Kill(other, 0); err != nil {
			t.Errorf("the server of another home was ended: %v", err)
		}
	})

	for _, c := range []struct {
		name  string
		names func(t *testing.T, lock *os.File) string
		held  bool
		why   string
	}{
		{"a lock left behind whose process ID is another program's now", func(t *testing.T, _ *os.File) string { t.Helper(); return strconv.Itoa(stranger(t)) }, false, "nothing holds its database"},
		{"a held lock that names another program", func(t *testing.T, _ *os.File) string { t.Helper(); return strconv.Itoa(stranger(t)) }, true, "doesn't hold it"},
		{"a lock another program holds", func(t *testing.T, lock *os.File) string { t.Helper(); return strconv.Itoa(stranger(t, lock)) }, true, "isn't a Nyte server"},
		{"a held lock that names another home's server", func(*testing.T, *os.File) string { return strconv.Itoa(other) }, true, "doesn't hold it"},
		{"a held lock that names nothing", func(*testing.T, *os.File) string { return "" }, true, "doesn't name a process"},
		{"a held lock that names every process", func(*testing.T, *os.File) string { return "-1" }, true, "doesn't name a process"},
	} {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			home := silentHome(t, c.names, c.held)
			if _, stderr, code := runNyte(t, home, "server", "restart", "--force", "--engine=false"); code != 1 || !strings.Contains(stderr, c.why) {
				t.Errorf("nyte server restart --force = exit %d, %q; want exit 1 and %q", code, stderr, c.why)
			}
			if !c.held {
				return
			}
			if err := os.Remove(filepath.Join(home, "server", "nyte.sock")); err != nil {
				t.Fatal(err)
			}
			if _, stderr, code := runNyte(t, home, "server", "restart", "--force", "--engine=false"); code != 1 || !strings.Contains(stderr, c.why) {
				t.Errorf("without a socket nyte server restart --force = exit %d, %q; want exit 1 and %q", code, stderr, c.why)
			}
		})
	}
}

func readState(t *testing.T, home string) string {
	t.Helper()

	stdout, stderr, code := runNyte(t, home, "server", "status", "--json")
	var status struct {
		State string `json:"state"`
	}
	if err := json.Unmarshal([]byte(stdout), &status); err != nil || code != 0 {
		t.Fatalf("nyte server status --json = exit %d, %q %q (%v)", code, stdout, stderr, err)
	}

	return status.State
}

func TestAHungServerWithoutASocketIsNotCalledStoppedAndEndsByForce(t *testing.T) {
	t.Parallel()

	home := shortHome(t, "nk-")
	startBackground(t, home)
	hung := suspendServer(t, home)
	if err := os.Remove(filepath.Join(home, "server", "nyte.sock")); err != nil {
		t.Fatal(err)
	}

	if state := readState(t, home); state != "unresponsive" {
		t.Errorf("nyte server status says %q, want unresponsive", state)
	}
	if stdout, _, _ := runNyte(t, home, "server", "status"); !strings.Contains(stdout, "takes no connections") {
		t.Errorf("nyte server status printed %q, want why it is unresponsive", stdout)
	}
	if _, stderr, code := runNyte(t, home, "server", "stop"); code != 1 || strings.Contains(stderr, "isn't running") {
		t.Errorf("nyte server stop = exit %d, %q; want exit 1, for the server still runs", code, stderr)
	}
	if err := syscall.Kill(hung, 0); err != nil {
		t.Fatalf("the server was ended without --force: %v", err)
	}

	if _, stderr, code := runNyte(t, home, "server", "restart", "--force", "--engine=false"); code != 0 || !strings.Contains(stderr, "Restarted the Nyte server") {
		t.Fatalf("nyte server restart --force = exit %d, %q", code, stderr)
	}
	if err := syscall.Kill(hung, 0); err == nil {
		t.Errorf("the hung server still runs as %d", hung)
	}
}

func TestAServerThatIsAboutToLetGoOfItsDatabaseIsWaitedFor(t *testing.T) {
	t.Parallel()

	ends := func() string {
		home := silentHome(t, func(*testing.T, *os.File) string { return strconv.Itoa(os.Getpid()) }, true)
		folder := filepath.Join(home, "server")
		if err := os.Remove(filepath.Join(folder, "nyte.sock")); err != nil {
			t.Fatal(err)
		}
		// A lock file that is gone is held by nobody.
		time.AfterFunc(500*time.Millisecond, func() { _ = os.Remove(filepath.Join(folder, "nyte.db.lock")) })

		return home
	}

	if state := readState(t, ends()); state != "stopped" {
		t.Errorf("nyte server status says %q of a server that ended, want stopped", state)
	}
	home := ends()
	if _, stderr, code := runNyte(t, home, "server", "restart", "--force", "--engine=false"); code != 0 || !strings.Contains(stderr, "it wasn't running") {
		t.Fatalf("nyte server restart --force = exit %d, %q", code, stderr)
	}
	stopOnExit(t, home)
}

func TestAServerThatHangsInItsStopEndsByForce(t *testing.T) {
	t.Parallel()

	for _, c := range []struct {
		name  string
		since string
		state string
	}{
		{"asked for the first time", "never", "running"},
		{"asked a moment ago", "0s", "running"},
		{"asked a minute ago", "1m", "unresponsive"},
	} {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			home := shortHome(t, "nk-")
			hung := exec.CommandContext(context.WithoutCancel(t.Context()), nyte, "server", "run", "--home", home)
			hung.Env = append(os.Environ(), hangsInStop+"="+c.since)
			hung.Stderr = t.Output()
			ended := listens(t, home, hung)

			if state := readState(t, home); state != c.state {
				t.Errorf("nyte server status says %q, want %s", state, c.state)
			}
			if c.since == "0s" {
				if stdout, _, _ := runNyte(t, home, "server", "status"); !strings.Contains(stdout, "Stopping since") {
					t.Errorf("nyte server status printed %q, want it to say the server is stopping", stdout)
				}
				return
			}
			if _, stderr, code := runNyte(t, home, "server", "restart", "--force", "--engine=false"); code != 0 {
				t.Fatalf("nyte server restart --force = exit %d, %q", code, stderr)
			}
			stopOnExit(t, home)
			select {
			case <-ended:
			case <-time.After(5 * time.Second):
				t.Error("the server that hangs in server.stop still runs")
			}
		})
	}
}

// hangsInStop makes the test binary a server that answers server.version and
// never server.stop. Its value is how long ago the server was first asked to.
const hangsInStop = "NYTE_TEST_HANGS_IN_STOP"

type hungVersion struct {
	api.Object
	Version    string    `json:"version"`
	Build      string    `json:"build"`
	Name       string    `json:"name"`
	StoppingAt time.Time `json:"stopping_at,omitzero"`
}

func hangInStop(home, since string) {
	fail := func(err error) {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	version := hungVersion{Version: "dev", Build: "hangs", Name: "Hung"}
	if since != "never" {
		ago, err := time.ParseDuration(since)
		if err != nil {
			fail(err)
		}
		version.StoppingAt = time.Now().Add(-ago)
	}
	folder := filepath.Join(home, "server")
	if err := os.MkdirAll(folder, 0o700); err != nil {
		fail(err)
	}
	database, err := store.Open(context.Background(), filepath.Join(folder, "nyte.db"))
	if err != nil {
		fail(err)
	}
	registry := api.NewRegistry(
		api.Define("server.version", "Report.", func(context.Context, api.Owner, api.None) (hungVersion, error) { return version, nil }),
		api.Define("server.stop", "Hang.", func(context.Context, api.Owner, stopParams) (api.None, error) { select {} }),
	)
	fail(errors.Join(connections.Serve(context.Background(), registry, slog.New(slog.DiscardHandler), connections.Socket{Path: filepath.Join(folder, "nyte.sock"), Admit: connections.Owner}), database.Close()))
}

// silentHome is a home whose socket takes connections and never answers, with
// a lock on its database that names a process.
func silentHome(t *testing.T, names func(*testing.T, *os.File) string, held bool) string {
	t.Helper()

	home := shortHome(t, "nk-")
	folder := filepath.Join(home, "server")
	if err := os.MkdirAll(folder, 0o700); err != nil {
		t.Fatal(err)
	}
	var listening net.ListenConfig
	listener, err := listening.Listen(t.Context(), "unix", filepath.Join(folder, "nyte.sock"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = listener.Close() })

	lock, err := os.Create(filepath.Join(folder, "nyte.db.lock"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = lock.Close() })
	if _, err := lock.WriteString(names(t, lock) + "\nthis-machine\n"); err != nil {
		t.Fatal(err)
	}
	if held {
		if err := syscall.Flock(int(lock.Fd()), syscall.LOCK_EX); err != nil {
			t.Fatal(err)
		}
	}

	return home
}

// listens starts a server in the foreground and waits until its home has a
// socket. The channel is closed once the server has ended.
func listens(t *testing.T, home string, server *exec.Cmd) <-chan struct{} {
	t.Helper()

	if err := server.Start(); err != nil {
		t.Fatal(err)
	}
	ended := make(chan struct{})
	go func() {
		defer close(ended)
		_ = server.Wait()
	}()
	t.Cleanup(func() {
		_ = server.Process.Kill()
		<-ended
	})
	for deadline := time.Now().Add(20 * time.Second); ; time.Sleep(10 * time.Millisecond) {
		if _, err := os.Stat(filepath.Join(home, "server", "nyte.sock")); err == nil {
			return ended
		}
		if time.Now().After(deadline) {
			t.Fatal("the server never listened")
		}
	}
}

// suspendServer keeps the server of a home from answering. The test's own
// server is the only one it can reach: it reads the process from the home.
func suspendServer(t *testing.T, home string) int {
	t.Helper()

	pid := serverPID(t, home)
	if err := syscall.Kill(pid, syscall.SIGSTOP); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if serverPID(t, home) == pid {
			_ = syscall.Kill(pid, syscall.SIGCONT)
		}
	})

	return pid
}

func serverPID(t *testing.T, home string) int {
	t.Helper()

	holder, err := os.ReadFile(filepath.Join(home, "server", "nyte.db.lock"))
	if err != nil {
		t.Fatal(err)
	}
	pid, err := strconv.Atoi(strings.Fields(string(holder))[0])
	if err != nil {
		t.Fatalf("lock file %q: %v", holder, err)
	}

	return pid
}

func TestStopTakesAwayTheSocketACrashedServerLeft(t *testing.T) {
	t.Parallel()

	home := shortHome(t, "nk-")
	startBackground(t, home)
	if err := syscall.Kill(serverPID(t, home), syscall.SIGKILL); err != nil {
		t.Fatal(err)
	}
	socket := filepath.Join(home, "server", "nyte.sock")
	for deadline := time.Now().Add(10 * time.Second); store.InUse(filepath.Join(home, "server", "nyte.db")); time.Sleep(10 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatal("the killed server still holds its database")
		}
	}
	if _, err := os.Stat(socket); err != nil {
		t.Fatalf("a crashed server left no socket: %v", err)
	}

	if _, stderr, code := runNyte(t, home, "server", "stop"); code != 0 || !strings.Contains(stderr, "isn't running") {
		t.Errorf("nyte server stop = exit %d, %q", code, stderr)
	}
	if _, err := os.Stat(socket); !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("the socket is still there after nyte server stop: %v", err)
	}
}

func TestStopAndRestartNameTheFilesWhoseTextIsLost(t *testing.T) {
	t.Parallel()

	home, folder := shortHome(t, "nk-"), t.TempDir()
	startBackground(t, home)
	file := filepath.Join(folder, "notes.txt")
	typeAndBlock := func() {
		t.Helper()

		if err := os.WriteFile(file, []byte("one\n"), 0o600); err != nil {
			t.Fatal(err)
		}
		change, err := json.Marshal(map[string]any{"folder": folder, "path": "notes.txt", "version": 1, "changes": []map[string]any{{"text": "typed\n"}}})
		if err != nil {
			t.Fatal(err)
		}
		if _, stderr, code := runNyte(t, home, "api", "call", "documents.change", string(change)); code != 0 {
			t.Fatalf("documents.change = exit %d, %q", code, stderr)
		}
		unsaved := filepath.Join(home, "server", "workspace", "unsaved")
		if err := errors.Join(os.MkdirAll(filepath.Dir(unsaved), 0o700), os.RemoveAll(unsaved), os.WriteFile(unsaved, nil, 0o600)); err != nil {
			t.Fatal(err)
		}
	}

	typeAndBlock()
	if _, stderr, code := runNyte(t, home, "server", "restart", "--engine=false"); code != 4 || !strings.Contains(stderr, "Restarted the Nyte server, but some unsaved text is lost") || !strings.Contains(stderr, file) {
		t.Errorf("nyte server restart = exit %d, %q; want exit 4 and the file", code, stderr)
	}
	if state := readState(t, home); state != "running" {
		t.Errorf("after the restart the server is %s", state)
	}
	typeAndBlock()
	if _, stderr, code := runNyte(t, home, "server", "stop"); code != 4 || !strings.Contains(stderr, "Stopped the Nyte server, but some unsaved text is lost") || !strings.Contains(stderr, file) {
		t.Errorf("nyte server stop = exit %d, %q; want exit 4 and the file", code, stderr)
	}
	if state := readState(t, home); state != "stopped" {
		t.Errorf("after the stop the server is %s", state)
	}
}
