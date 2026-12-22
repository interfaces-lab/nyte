package cli_test

import (
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/connections"
)

func TestTheServerServesTheUIBesideItsBinary(t *testing.T) {
	t.Parallel()

	tools := t.TempDir()
	standIn := []byte("#!/bin/sh\n/usr/bin/env > engine-env.part && /bin/mv engine-env.part engine-env\nexec /bin/sleep 600\n")
	env := append(os.Environ(), "PATH="+tools+":"+os.Getenv("PATH"))

	for _, tc := range []struct {
		name, want string
		files      []fakeFile
	}{
		{"shipped", "shipped-ui", []fakeFile{
			{"ui/index.html", []byte("shipped-ui"), 0o644},
			{"../apps/desktop/out/renderer/index.html", []byte("checkout-ui"), 0o644},
		}},
		{"checkout", "checkout-ui", []fakeFile{{"../apps/desktop/out/renderer/index.html", []byte("checkout-ui"), 0o644}}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			files := append([]fakeFile{{filepath.Join(tools, "node"), standIn, 0o755}}, tc.files...)
			home, _, _ := runServerWithFakeEngine(t, files, env)

			req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, "http://nyte/", http.NoBody)
			if err != nil {
				t.Fatal(err)
			}
			resp, err := connections.Client(filepath.Join(home, "server", "nyte.sock")).Do(req)
			if err != nil {
				t.Fatal(err)
			}
			defer func() { _ = resp.Body.Close() }()

			if body, err := io.ReadAll(resp.Body); err != nil || !strings.Contains(string(body), tc.want) {
				t.Errorf("GET / = %q, %v, want %q", body, err, tc.want)
			}
		})
	}
}
