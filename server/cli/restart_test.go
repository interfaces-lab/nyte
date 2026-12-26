package cli_test

import (
	"context"
	"log/slog"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"syscall"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/connections"
	"github.com/interfaces-lab/nyte/server/internal/procinfo"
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

func serveOnly(t *testing.T, method func(*standIn) api.Method) *standIn {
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

	ctx, stop := context.WithCancel(context.Background())
	admit := func(*http.Request, uint64) (api.Caller, error) { return api.Owner{}, nil }
	handler := connections.NewHandler(ctx, api.NewRegistry(method(s)), slog.New(slog.DiscardHandler), admit, nil)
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

func TestRestartByForceEndsAServerThatDoesNotAnswerAndNoOther(t *testing.T) {
	t.Parallel()

	home := shortHome(t, "nk-")
	startBackground(t, home)
	hung := serverPID(t, home)
	if err := syscall.Kill(hung, syscall.SIGSTOP); err != nil {
		t.Fatal(err)
	}

	if _, stderr, code := runNyte(t, home, "server", "restart", "--force", "--engine=false"); code != 0 {
		_ = syscall.Kill(hung, syscall.SIGCONT)
		t.Fatalf("nyte server restart --force = exit %d, %q", code, stderr)
	}
	if err := syscall.Kill(hung, 0); err == nil {
		t.Errorf("the server that didn't answer still runs as %d", hung)
	}
	if now := serverPID(t, home); now == hung {
		t.Errorf("the server still runs as %d", now)
	}

	other := serveOnly(t, func(*standIn) api.Method {
		return api.Define("server.other", "Stand in.", func(context.Context, api.Owner, api.None) (api.None, error) {
			return api.None{}, nil
		})
	})
	if _, stderr, code := runNyte(t, other.home, "server", "restart", "--force", "--engine=false"); code != 1 || !strings.Contains(stderr, "Can't end the Nyte server") {
		t.Errorf("nyte server restart --force against another program = exit %d, %q; want exit 1", code, stderr)
	}
}

func serverPID(t *testing.T, home string) int {
	t.Helper()

	own, err := procinfo.Own()
	if err != nil {
		t.Fatal(err)
	}
	for _, pid := range own {
		if argv, err := procinfo.Argv(pid); err == nil && len(argv) > 4 && argv[2] == "run" && argv[4] == home {
			return pid
		}
	}
	t.Fatalf("no server runs in %s", home)

	return 0
}
