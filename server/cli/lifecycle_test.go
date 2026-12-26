package cli_test

import (
	"bytes"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/client"
)

func startBackground(t *testing.T, home string) {
	t.Helper()

	if stdout, stderr, code := runNyte(t, home, "server", "start", "--engine=false", "--log-level", "debug"); code != 0 {
		t.Fatalf("nyte server start failed (exit %d):\n%s%s", code, stdout, stderr)
	}
	t.Cleanup(func() {
		if stdout, stderr, code := runNyte(t, home, "server", "stop"); code != 0 {
			t.Errorf("nyte server stop failed (exit %d):\n%s%s", code, stdout, stderr)
		}
	})
}

func TestStartKeepsTheLogBoundedAndStatusSaysWhetherTheEngineIsThere(t *testing.T) {
	t.Parallel()

	home := shortHome(t, "nl-")
	log := filepath.Join(home, "server", "server.log")
	old := bytes.Repeat([]byte("an old line\n"), 2<<20)
	if err := os.MkdirAll(filepath.Dir(log), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(log, old, 0o600); err != nil {
		t.Fatal(err)
	}

	seedDatabase(t, home)
	startBackground(t, home)

	engine := func() string {
		t.Helper()
		stdout, stderr, code := runNyte(t, home, "server", "status", "--json")
		if code != 0 {
			t.Fatalf("nyte server status failed (exit %d):\n%s%s", code, stdout, stderr)
		}
		var status struct {
			Engine string `json:"engine"`
		}
		if err := json.Unmarshal([]byte(stdout), &status); err != nil {
			t.Fatalf("status --json %q: %v", stdout, err)
		}

		return status.Engine
	}

	if got := engine(); got != "not_connected" {
		t.Errorf("engine status = %q, want not_connected", got)
	}

	worker, err := client.DialServing(t.Context(), filepath.Join(home, "server", "engine.sock"), func(context.Context, string, jsontext.Value, func(any) error) (any, error) {
		return struct{}{}, nil
	}, "models")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = worker.Close() })

	if got := engine(); got != "connected" {
		t.Errorf("engine status with models served = %q, want connected", got)
	}

	if aside, err := os.ReadFile(log + ".1"); err != nil || !bytes.Equal(aside, old) {
		t.Errorf("old log at %s.1 has %d bytes (%v), want %d", log, len(aside), err, len(old))
	}
	if written, err := os.ReadFile(log); err != nil || !strings.Contains(string(written), `level=DEBUG msg="a call" method=server.version`) || strings.Contains(string(written), "an old line") {
		t.Errorf("new log:\n%s\nwant fresh debug log", written)
	}
}

func TestAStartedServerMovesItsLogAsideOnSIGHUPAndKeepsRunning(t *testing.T) {
	t.Parallel()

	home := shortHome(t, "nh-")
	seedDatabase(t, home)
	startBackground(t, home)

	holder, err := os.ReadFile(filepath.Join(home, "server", "nyte.db.lock"))
	if err != nil {
		t.Fatal(err)
	}
	pid, err := strconv.Atoi(strings.Fields(string(holder))[0])
	if err != nil {
		t.Fatalf("lock file %q: %v", holder, err)
	}

	log := filepath.Join(home, "server", "server.log")
	grown := bytes.Repeat([]byte("a line from a long day\n"), (16<<20)/23+1)
	f, err := os.OpenFile(log, os.O_WRONLY|os.O_APPEND, 0o600)
	if err != nil {
		t.Fatal(err)
	}
	_, wrote := f.Write(grown)
	if err := errors.Join(wrote, f.Close()); err != nil {
		t.Fatal(err)
	}

	if err := syscall.Kill(pid, syscall.SIGHUP); err != nil {
		t.Fatal(err)
	}

	for deadline := time.Now().Add(10 * time.Second); ; time.Sleep(50 * time.Millisecond) {
		stdout, _, code := runNyte(t, home, "server", "status", "--json")
		aside, _ := os.Stat(log + ".1")
		fresh, _ := os.ReadFile(log)
		if code == 0 && strings.Contains(stdout, `"state":"running"`) && aside != nil && aside.Size() > 16<<20 && len(fresh) < 1<<20 && strings.Contains(string(fresh), "method=server.version") {
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("10s after SIGHUP: log=%d bytes, .1=%v, status=%s (exit %d)", len(fresh), aside, stdout, code)
		}
	}
}
