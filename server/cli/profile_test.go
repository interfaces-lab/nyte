package cli_test

import (
	"context"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// servesHeap asks the Unix socket at socket for the heap profile, and
// answers whether it served it.
func servesHeap(t *testing.T, socket string) bool {
	t.Helper()

	over := &http.Client{Transport: &http.Transport{DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		var d net.Dialer
		return d.DialContext(ctx, "unix", socket)
	}}}
	req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, "http://nyte/debug/pprof/heap?debug=1", nil)
	if err != nil {
		t.Fatal(err)
	}
	resp, err := over.Do(req)
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatal(err)
	}
	return strings.Contains(string(body), "# runtime.MemStats")
}

func TestProfilesAreServedOnlyOnTheDebugSocketAndOnlyWhenNYTE_PPROFAsks(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		env    []string
		served bool
	}{
		{env: nil, served: false},
		{env: []string{"NYTE_PPROF=0"}, served: false},
		{env: []string{"NYTE_PPROF=1"}, served: true},
	} {
		server := filepath.Join(serve(t, tc.env...), "server")

		// The desktop app forwards the owner's socket to its windows' web
		// origin, so it never serves the profiles.
		if servesHeap(t, filepath.Join(server, "nyte.sock")) {
			t.Errorf("with %q the owner's socket served the heap profile; profiles go on debug.sock alone, in cli/profile.go", tc.env)
		}
		debug := filepath.Join(server, "debug.sock")
		if tc.served {
			// The server opens debug.sock beside its others, a moment after.
			for deadline := time.Now().Add(10 * time.Second); !servesHeap(t, debug); {
				if time.Now().After(deadline) {
					t.Fatalf("with %q debug.sock never served the heap profile", tc.env)
				}
			}
			if info, err := os.Stat(debug); err != nil || info.Mode().Perm() != 0o600 {
				t.Errorf("debug.sock is %v, %v; want only its owner to open it", info.Mode(), err)
			}
		} else if _, err := os.Stat(debug); err == nil {
			t.Errorf("with %q the server made debug.sock; want it only with NYTE_PPROF=1", tc.env)
		}
	}
}
