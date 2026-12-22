package cli_test

import (
	"context"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
)

func TestStopIfSafeLeavesAServerTooOldToTellRunningAndExitsThree(t *testing.T) {
	t.Parallel()

	stopped := make(chan struct{}, 1)
	s := serveOnly(t, func(*standIn) api.Method {
		return api.Define("server.stop", "Stop.", func(context.Context, api.Owner, api.None) (api.None, error) {
			stopped <- struct{}{}

			return api.None{}, nil
		})
	})

	stdout, stderr, code := runNyte(t, s.home, "server", "stop", "--if-safe")
	if code != 3 || stdout != "" || !strings.Contains(stderr, "too old") {
		t.Errorf("nyte server stop --if-safe = exit %d, stdout=%q stderr=%q; want exit 3 saying the server is too old", code, stdout, stderr)
	}
	if len(stopped) != 0 {
		t.Error("the server that doesn't know if_safe was stopped")
	}
}

func TestIfSafeStopsARealServerOnlyOnceNothingIsLost(t *testing.T) {
	t.Parallel()

	home := shortHome(t, "ns-")
	if _, stderr, code := runNyte(t, home, "server", "start", "--engine=false"); code != 0 {
		t.Fatalf("nyte server start = exit %d, %q", code, stderr)
	}
	stopOnExit(t, home)

	term := nytetest.NewID("term")
	if _, stderr, code := runNyte(t, home, "api", "call", "terminals.start", `{"id":"`+term+`","folder":"/","command":"exec sleep 600","columns":80,"rows":24}`); code != 0 {
		t.Fatalf("terminals.start = exit %d, %q", code, stderr)
	}

	started := func() string {
		t.Helper()

		stdout, stderr, code := runNyte(t, home, "api", "call", "server.version")
		if code != 0 {
			t.Fatalf("server.version = exit %d, %q; want the server running", code, stderr)
		}

		return stdout
	}

	before := started()
	for _, verb := range []string{"stop", "restart"} {
		stdout, stderr, code := runNyte(t, home, "server", verb, "--if-safe")
		if code != 3 || stdout != "" || !strings.Contains(stderr, "exec sleep 600") {
			t.Errorf("nyte server %s --if-safe = exit %d, stdout=%q stderr=%q; want exit 3 naming the terminal's command", verb, code, stdout, stderr)
		}
	}
	if after := started(); after != before {
		t.Errorf("after the refusals server.version is %s, want the same server, %s", after, before)
	}

	if _, stderr, code := runNyte(t, home, "api", "call", "terminals.stop", `{"id":"`+term+`"}`); code != 0 {
		t.Fatalf("terminals.stop = exit %d, %q", code, stderr)
	}

	for _, want := range []string{"Stopped the Nyte server", "isn't running"} {
		if _, stderr, code := runNyte(t, home, "server", "stop", "--if-safe"); code != 0 || !strings.Contains(stderr, want) {
			t.Errorf("nyte server stop --if-safe = exit %d, %q; want exit 0 saying %q", code, stderr, want)
		}
	}
}
