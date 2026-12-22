package webui_test

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/interfaces-lab/nyte/server/internal/webui"
)

const (
	noCache   = "no-cache"
	immutable = "public, max-age=31536000, immutable"
)

func get(t *testing.T, h http.Handler, method, target string) *httptest.ResponseRecorder {
	t.Helper()
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequestWithContext(t.Context(), method, target, nil))
	if got := rec.Header().Get("X-Content-Type-Options"); got != "nosniff" {
		t.Errorf("%s %s: X-Content-Type-Options = %q, want nosniff", method, target, got)
	}
	return rec
}

func TestAnAppRouteGetsIndexAndAMissingFileDoesNot(t *testing.T) {
	t.Parallel()

	bundle := fstest.MapFS{
		"index.html":               &fstest.MapFile{Data: []byte("<!doctype html><html><body>nyte-app</body></html>")},
		"assets/index-a1b2c3d4.js": &fstest.MapFile{Data: []byte("console.log('nyte');")},
		"favicon.ico":              &fstest.MapFile{Data: []byte{0, 0, 1, 0}},
	}

	for _, tc := range []struct {
		method, target string
		status         int
		cache, body    string
	}{
		{http.MethodGet, "/", http.StatusOK, noCache, "nyte-app"},
		{http.MethodGet, "/index.html", http.StatusOK, noCache, "nyte-app"},
		{http.MethodGet, "/chats/abc", http.StatusOK, noCache, "nyte-app"},
		{http.MethodGet, "/assets/index-a1b2c3d4.js", http.StatusOK, immutable, "console.log('nyte');"},
		{http.MethodGet, "/favicon.ico", http.StatusOK, noCache, ""},
		{http.MethodHead, "/assets/index-a1b2c3d4.js", http.StatusOK, immutable, ""},
		{http.MethodGet, "/assets/missing-12345678.js", http.StatusNotFound, "", ""},
		{http.MethodGet, "/nope.js", http.StatusNotFound, "", ""},
		{http.MethodGet, "/api/unknown", http.StatusNotFound, "", ""},
	} {
		rec := get(t, webui.Handler(bundle), tc.method, tc.target)
		if rec.Code != tc.status {
			t.Errorf("%s %s: status = %d, want %d", tc.method, tc.target, rec.Code, tc.status)
			continue
		}
		if tc.cache != "" && rec.Header().Get("Cache-Control") != tc.cache {
			t.Errorf("%s %s: Cache-Control = %q, want %q", tc.method, tc.target, rec.Header().Get("Cache-Control"), tc.cache)
		}
		if !strings.Contains(rec.Body.String(), tc.body) || (tc.method == http.MethodHead && rec.Body.Len() != 0) {
			t.Errorf("%s %s: body = %q, want %q", tc.method, tc.target, rec.Body.String(), tc.body)
		}
	}
}

func TestABuildWithoutTheBundleSaysSo(t *testing.T) {
	t.Parallel()

	h := webui.Handler(os.DirFS(filepath.Join(t.TempDir(), "ui")))
	for _, target := range []string{"/", "/chats/abc"} {
		rec := get(t, h, http.MethodGet, target)
		if rec.Code != http.StatusOK || rec.Header().Get("Content-Type") != "text/html; charset=utf-8" || !strings.Contains(rec.Body.String(), "no web UI") {
			t.Errorf("GET %s = %d %q %q, want the notice page", target, rec.Code, rec.Header().Get("Content-Type"), rec.Body.String())
		}
	}
}
