package webui_test

import (
	"context"
	"encoding/json/v2"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/connections"
	"github.com/interfaces-lab/nyte/server/webui"
)

const (
	noCache   = "no-cache"
	immutable = "public, max-age=31536000, immutable"
)

func TestFallbackWhenIndexAbsent(t *testing.T) {
	t.Parallel()

	handlers := []struct {
		name    string
		handler http.Handler
	}{
		{name: "nil fs", handler: webui.NewHandler(nil)},
		{name: "empty fs", handler: webui.NewHandler(fstest.MapFS{".gitkeep": &fstest.MapFile{}})},
	}

	for _, tc := range handlers {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			for _, target := range []string{"/", "/chats/abc"} {
				rec := httptest.NewRecorder()
				req := httptest.NewRequestWithContext(t.Context(), http.MethodGet, target, nil)
				tc.handler.ServeHTTP(rec, req)

				if rec.Code != http.StatusOK {
					t.Fatalf("GET %s: status = %d, want %d", target, rec.Code, http.StatusOK)
				}

				if got := rec.Header().Get("Content-Type"); got != "text/html; charset=utf-8" {
					t.Errorf("GET %s: Content-Type = %q, want text/html; charset=utf-8", target, got)
				}

				if got := rec.Header().Get("Cache-Control"); got != noCache {
					t.Errorf("GET %s: Cache-Control = %q, want %q", target, got, noCache)
				}

				if got := rec.Header().Get("X-Content-Type-Options"); got != "nosniff" {
					t.Errorf("GET %s: X-Content-Type-Options = %q, want nosniff", target, got)
				}

				body := rec.Body.String()
				if !strings.Contains(body, "not embedded") {
					t.Errorf("GET %s: fallback body missing notice: %q", target, body)
				}

				for _, forbidden := range []string{"<script", "http://", "https://"} {
					if strings.Contains(body, forbidden) {
						t.Errorf("GET %s: fallback body contains external/script marker %q", target, forbidden)
					}
				}
			}

			for _, target := range []string{"/api", "/api/unknown", "/.gitkeep", "/nope.js", "/assets/missing.js"} {
				rec := httptest.NewRecorder()
				req := httptest.NewRequestWithContext(t.Context(), http.MethodGet, target, nil)
				tc.handler.ServeHTTP(rec, req)

				if rec.Code != http.StatusNotFound {
					t.Errorf("GET %s: status = %d, want %d", target, rec.Code, http.StatusNotFound)
				}
			}
		})
	}
}

var embeddedAssetRef = regexp.MustCompile(`(?:src|href)=["'](?:\./|/)?(assets/[^"']+)["']`)

func TestEmbeddedHandler(t *testing.T) {
	t.Parallel()

	h := webui.Handler()

	var rootBody string
	for _, target := range []string{"/", "/chats/abc"} {
		rec := httptest.NewRecorder()
		req := httptest.NewRequestWithContext(t.Context(), http.MethodGet, target, nil)
		h.ServeHTTP(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("GET %s: status = %d, want %d", target, rec.Code, http.StatusOK)
		}

		if got := rec.Header().Get("Content-Type"); got != "text/html; charset=utf-8" {
			t.Errorf("GET %s: Content-Type = %q, want text/html; charset=utf-8", target, got)
		}

		if got := rec.Header().Get("Cache-Control"); got != noCache {
			t.Errorf("GET %s: Cache-Control = %q, want %q", target, got, noCache)
		}

		if got := rec.Header().Get("X-Content-Type-Options"); got != "nosniff" {
			t.Errorf("GET %s: X-Content-Type-Options = %q, want nosniff", target, got)
		}

		if target == "/" {
			rootBody = rec.Body.String()
		}
	}

	for _, target := range []string{"/api", "/api/unknown", "/.gitkeep", "/assets/../index.html", "/assets/missing.js"} {
		rec := httptest.NewRecorder()
		req := httptest.NewRequestWithContext(t.Context(), http.MethodGet, target, nil)
		h.ServeHTTP(rec, req)

		if rec.Code != http.StatusNotFound {
			t.Errorf("GET %s: status = %d, want %d", target, rec.Code, http.StatusNotFound)
		}
	}

	diskIndex, err := os.ReadFile("dist/index.html")
	if errors.Is(err, os.ErrNotExist) {
		if !strings.Contains(rootBody, "not embedded") {
			t.Errorf("GET /: without dist/index.html expected fallback notice, got %q", rootBody)
		}
		return
	}
	if err != nil {
		t.Fatal(err)
	}

	if rootBody != string(diskIndex) {
		t.Fatalf("GET /: embedded body did not match dist/index.html")
	}

	for _, match := range embeddedAssetRef.FindAllStringSubmatch(rootBody, -1) {
		target := "/" + match[1]
		rec := httptest.NewRecorder()
		req := httptest.NewRequestWithContext(t.Context(), http.MethodGet, target, nil)
		h.ServeHTTP(rec, req)

		if rec.Code != http.StatusOK {
			t.Errorf("GET %s: status = %d, want %d", target, rec.Code, http.StatusOK)
			continue
		}

		if got := rec.Header().Get("Cache-Control"); got != immutable {
			t.Errorf("GET %s: Cache-Control = %q, want %q", target, got, immutable)
		}

		if got := rec.Header().Get("X-Content-Type-Options"); got != "nosniff" {
			t.Errorf("GET %s: X-Content-Type-Options = %q, want nosniff", target, got)
		}

		if rec.Body.Len() == 0 {
			t.Errorf("GET %s: empty asset body", target)
		}
	}
}

func TestBundleServing(t *testing.T) {
	t.Parallel()

	bundle := fstest.MapFS{
		"index.html":               &fstest.MapFile{Data: []byte("<!doctype html><html><body>nyte-app</body></html>")},
		"assets/index-a1b2c3d4.js": &fstest.MapFile{Data: []byte("console.log('nyte');")},
		"assets/style-deadbeef.css": &fstest.MapFile{
			Data: []byte("body{margin:0}"),
		},
		"favicon.ico":        &fstest.MapFile{Data: []byte{0, 0, 1, 0}},
		"site-manifest.json": &fstest.MapFile{Data: []byte(`{"name":"Nyte"}`)},
		"worker-ABC12345.js": &fstest.MapFile{Data: []byte("self.onmessage=()=>{}")},
		".gitkeep":           &fstest.MapFile{Data: []byte{}},
		"assets/.hidden":     &fstest.MapFile{Data: []byte("secret")},
	}

	h := webui.NewHandler(bundle)

	cases := []struct {
		name            string
		method          string
		target          string
		wantStatus      int
		wantCache       string
		wantContentType string
		wantBody        string
		wantAllow       string
	}{
		{
			name:            "root serves index.html with no-cache",
			method:          http.MethodGet,
			target:          "/",
			wantStatus:      http.StatusOK,
			wantCache:       noCache,
			wantContentType: "text/html; charset=utf-8",
			wantBody:        "nyte-app",
		},
		{
			name:            "explicit index.html serves without redirect",
			method:          http.MethodGet,
			target:          "/index.html",
			wantStatus:      http.StatusOK,
			wantCache:       noCache,
			wantContentType: "text/html; charset=utf-8",
			wantBody:        "nyte-app",
		},
		{
			name:            "hashed js asset gets immutable cache",
			method:          http.MethodGet,
			target:          "/assets/index-a1b2c3d4.js",
			wantStatus:      http.StatusOK,
			wantCache:       immutable,
			wantContentType: "javascript",
			wantBody:        "console.log('nyte');",
		},
		{
			name:            "hashed css asset gets immutable cache",
			method:          http.MethodGet,
			target:          "/assets/style-deadbeef.css",
			wantStatus:      http.StatusOK,
			wantCache:       immutable,
			wantContentType: "text/css",
			wantBody:        "body{margin:0}",
		},
		{
			name:       "unhashed root file gets no-cache",
			method:     http.MethodGet,
			target:     "/favicon.ico",
			wantStatus: http.StatusOK,
			wantCache:  noCache,
		},
		{
			name:       "unhashed hyphenated root file gets no-cache",
			method:     http.MethodGet,
			target:     "/site-manifest.json",
			wantStatus: http.StatusOK,
			wantCache:  noCache,
		},
		{
			name:            "hashed root file gets immutable cache",
			method:          http.MethodGet,
			target:          "/worker-ABC12345.js",
			wantStatus:      http.StatusOK,
			wantCache:       immutable,
			wantContentType: "javascript",
		},
		{
			name:            "spa route falls back to index.html",
			method:          http.MethodGet,
			target:          "/chats/abc",
			wantStatus:      http.StatusOK,
			wantCache:       noCache,
			wantContentType: "text/html; charset=utf-8",
			wantBody:        "nyte-app",
		},
		{
			name:       "missing asset under assets returns 404",
			method:     http.MethodGet,
			target:     "/assets/missing-12345678.js",
			wantStatus: http.StatusNotFound,
		},
		{
			name:       "missing root file with extension returns 404",
			method:     http.MethodGet,
			target:     "/nope.js",
			wantStatus: http.StatusNotFound,
		},
		{
			name:       "api prefix returns 404 instead of spa fallback",
			method:     http.MethodGet,
			target:     "/api/unknown",
			wantStatus: http.StatusNotFound,
		},
		{
			name:       "bare api path returns 404",
			method:     http.MethodGet,
			target:     "/api",
			wantStatus: http.StatusNotFound,
		},
		{
			name:       "gitkeep is hidden",
			method:     http.MethodGet,
			target:     "/.gitkeep",
			wantStatus: http.StatusNotFound,
		},
		{
			name:       "nested dotfile is hidden",
			method:     http.MethodGet,
			target:     "/assets/.hidden",
			wantStatus: http.StatusNotFound,
		},
		{
			name:       "path traversal is rejected",
			method:     http.MethodGet,
			target:     "/assets/../index.html",
			wantStatus: http.StatusNotFound,
		},
		{
			name:            "head root returns headers with empty body",
			method:          http.MethodHead,
			target:          "/",
			wantStatus:      http.StatusOK,
			wantCache:       noCache,
			wantContentType: "text/html; charset=utf-8",
		},
		{
			name:            "head hashed asset returns immutable header with empty body",
			method:          http.MethodHead,
			target:          "/assets/index-a1b2c3d4.js",
			wantStatus:      http.StatusOK,
			wantCache:       immutable,
			wantContentType: "javascript",
		},
		{
			name:       "post is method not allowed",
			method:     http.MethodPost,
			target:     "/",
			wantStatus: http.StatusMethodNotAllowed,
			wantAllow:  "GET, HEAD",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			rec := httptest.NewRecorder()
			req := httptest.NewRequestWithContext(t.Context(), tc.method, tc.target, nil)
			h.ServeHTTP(rec, req)

			if rec.Code != tc.wantStatus {
				t.Fatalf("%s %s: status = %d, want %d (body: %q)", tc.method, tc.target, rec.Code, tc.wantStatus, rec.Body.String())
			}

			if got := rec.Header().Get("X-Content-Type-Options"); got != "nosniff" {
				t.Errorf("X-Content-Type-Options = %q, want nosniff", got)
			}

			if tc.wantCache != "" {
				if got := rec.Header().Get("Cache-Control"); got != tc.wantCache {
					t.Errorf("Cache-Control = %q, want %q", got, tc.wantCache)
				}
			}

			if tc.wantContentType != "" {
				if got := rec.Header().Get("Content-Type"); !strings.Contains(got, tc.wantContentType) {
					t.Errorf("Content-Type = %q, want substring %q", got, tc.wantContentType)
				}
			}

			if tc.wantAllow != "" {
				if got := rec.Header().Get("Allow"); got != tc.wantAllow {
					t.Errorf("Allow = %q, want %q", got, tc.wantAllow)
				}
			}

			if tc.method == http.MethodHead && rec.Body.Len() != 0 {
				t.Errorf("HEAD body length = %d, want 0", rec.Body.Len())
			}

			if tc.wantBody != "" && !strings.Contains(rec.Body.String(), tc.wantBody) {
				t.Errorf("body = %q, want substring %q", rec.Body.String(), tc.wantBody)
			}
		})
	}
}

func TestOriginEnforcement(t *testing.T) {
	t.Parallel()

	h := webui.NewHandler(fstest.MapFS{
		"index.html": &fstest.MapFile{Data: []byte("<!doctype html>ok")},
	})

	cases := []struct {
		name       string
		url        string
		host       string
		origin     string
		wantStatus int
	}{
		{
			name:       "same-origin https matches host",
			url:        "https://nyte.tail.ts.net/",
			host:       "nyte.tail.ts.net",
			origin:     "https://nyte.tail.ts.net",
			wantStatus: http.StatusOK,
		},
		{
			name:       "same-origin is case-insensitive with explicit default port",
			url:        "https://nyte.tail.ts.net/",
			host:       "nyte.tail.ts.net",
			origin:     "https://NYTE.TAIL.TS.NET:443",
			wantStatus: http.StatusOK,
		},
		{
			name:       "same-origin implicit port matches explicit default host port",
			url:        "https://nyte.tail.ts.net:443/",
			host:       "nyte.tail.ts.net:443",
			origin:     "https://nyte.tail.ts.net",
			wantStatus: http.StatusOK,
		},
		{
			name:       "same-origin http default port 80",
			url:        "http://nyte.local/",
			host:       "nyte.local",
			origin:     "http://nyte.local:80",
			wantStatus: http.StatusOK,
		},
		{
			name:       "same-origin custom port",
			url:        "https://nyte.tail.ts.net:8443/",
			host:       "nyte.tail.ts.net:8443",
			origin:     "https://nyte.tail.ts.net:8443",
			wantStatus: http.StatusOK,
		},
		{
			name:       "cross-origin refused",
			url:        "https://nyte.tail.ts.net/",
			host:       "nyte.tail.ts.net",
			origin:     "https://evil.example",
			wantStatus: http.StatusForbidden,
		},
		{
			name:       "mismatched port refused",
			url:        "https://nyte.tail.ts.net/",
			host:       "nyte.tail.ts.net",
			origin:     "https://nyte.tail.ts.net:8443",
			wantStatus: http.StatusForbidden,
		},
		{
			name:       "http origin against tls request refused",
			url:        "https://nyte.tail.ts.net/",
			host:       "nyte.tail.ts.net",
			origin:     "http://nyte.tail.ts.net",
			wantStatus: http.StatusForbidden,
		},
		{
			name:       "null origin refused",
			url:        "https://nyte.tail.ts.net/",
			host:       "nyte.tail.ts.net",
			origin:     "null",
			wantStatus: http.StatusForbidden,
		},
		{
			name:       "non-http scheme refused",
			url:        "https://nyte.tail.ts.net/",
			host:       "nyte.tail.ts.net",
			origin:     "file:///etc/passwd",
			wantStatus: http.StatusForbidden,
		},
		{
			name:       "origin with empty query refused",
			url:        "https://nyte.tail.ts.net/",
			host:       "nyte.tail.ts.net",
			origin:     "https://nyte.tail.ts.net?",
			wantStatus: http.StatusForbidden,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			rec := httptest.NewRecorder()
			req := httptest.NewRequestWithContext(t.Context(), http.MethodGet, tc.url, nil)
			req.Host = tc.host
			req.Header.Set("Origin", tc.origin)
			h.ServeHTTP(rec, req)

			if rec.Code != tc.wantStatus {
				t.Fatalf("status = %d, want %d (body: %q)", rec.Code, tc.wantStatus, rec.Body.String())
			}

			if tc.wantStatus != http.StatusForbidden {
				return
			}

			if got := rec.Header().Get("Content-Type"); got != "application/json" {
				t.Errorf("Content-Type = %q, want application/json", got)
			}

			var apiErr api.Error
			if err := json.Unmarshal(rec.Body.Bytes(), &apiErr); err != nil {
				t.Fatalf("decode error response: %v (body: %q)", err, rec.Body.String())
			}

			if apiErr.Code != api.CodeDenied {
				t.Errorf("error code = %q, want %q", apiErr.Code, api.CodeDenied)
			}
		})
	}
}

func serveSocket(t *testing.T, admit connections.Admit) string {
	t.Helper()

	dir, err := os.MkdirTemp("/tmp", "nyte-webui-") //nolint:usetesting // t.TempDir is too long for a Unix socket path.
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() { _ = os.RemoveAll(dir) })

	socket := filepath.Join(dir, "s")
	ctx, stop := context.WithCancel(context.Background())
	served := make(chan error, 1)

	go func() {
		served <- connections.Serve(
			ctx,
			api.NewRegistry(),
			slog.New(slog.DiscardHandler),
			connections.Socket{
				Path:   socket,
				Admit:  admit,
				Routes: map[string]http.Handler{"GET /": webui.Handler()},
			},
		)
	}()

	t.Cleanup(func() {
		stop()

		if serveErr := <-served; serveErr != nil {
			t.Errorf("server stopped with error: %v", serveErr)
		}
	})

	return socket
}

func doSocketRequest(t *testing.T, socket, origin string) *http.Response {
	t.Helper()

	client := connections.Client(socket)
	deadline := time.Now().Add(10 * time.Second)

	for {
		req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, "http://nyte/", nil)
		if err != nil {
			t.Fatal(err)
		}

		if origin != "" {
			req.Header.Set("Origin", origin)
		}

		resp, err := client.Do(req)
		if err == nil {
			return resp
		}

		if time.Now().After(deadline) {
			t.Fatalf("server never answered on %s: %v", socket, err)
		}

		runtime.Gosched()
	}
}

func TestUnixSocketContract(t *testing.T) {
	t.Parallel()

	t.Run("local owner receives index at root", func(t *testing.T) {
		t.Parallel()

		socket := serveSocket(t, connections.Owner)
		resp := doSocketRequest(t, socket, "")
		defer resp.Body.Close()

		body, err := io.ReadAll(resp.Body)
		if err != nil {
			t.Fatal(err)
		}

		if resp.StatusCode != http.StatusOK {
			t.Fatalf("status = %d, want %d (body: %q)", resp.StatusCode, http.StatusOK, body)
		}

		if got := resp.Header.Get("Content-Type"); got != "text/html; charset=utf-8" {
			t.Errorf("Content-Type = %q, want text/html; charset=utf-8", got)
		}

		if got := resp.Header.Get("Cache-Control"); got != noCache {
			t.Errorf("Cache-Control = %q, want %q", got, noCache)
		}

		if got := resp.Header.Get("X-Content-Type-Options"); got != "nosniff" {
			t.Errorf("X-Content-Type-Options = %q, want nosniff", got)
		}
	})

	t.Run("local request with any Origin is refused", func(t *testing.T) {
		t.Parallel()

		socket := serveSocket(t, connections.Owner)
		resp := doSocketRequest(t, socket, "http://nyte")
		defer resp.Body.Close()

		if resp.StatusCode != http.StatusForbidden {
			t.Fatalf("status = %d, want %d", resp.StatusCode, http.StatusForbidden)
		}
	})

	t.Run("unidentified peer is refused", func(t *testing.T) {
		t.Parallel()

		socket := serveSocket(t, func(*http.Request, uint64) (api.Caller, error) {
			return nil, errors.New("unidentified peer")
		})
		resp := doSocketRequest(t, socket, "")
		defer resp.Body.Close()

		assertDenied(t, resp)
	})

	t.Run("stranger is refused", func(t *testing.T) {
		t.Parallel()

		socket := serveSocket(t, func(*http.Request, uint64) (api.Caller, error) {
			return api.Stranger{}, nil
		})
		resp := doSocketRequest(t, socket, "")
		defer resp.Body.Close()

		assertDenied(t, resp)
	})

	t.Run("engine is refused", func(t *testing.T) {
		t.Parallel()

		socket := serveSocket(t, connections.Engine)
		resp := doSocketRequest(t, socket, "")
		defer resp.Body.Close()

		assertDenied(t, resp)
	})
}

func assertDenied(t *testing.T, resp *http.Response) {
	t.Helper()

	body, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatal(err)
	}

	if resp.StatusCode != http.StatusForbidden {
		t.Fatalf("status = %d, want %d (body: %q)", resp.StatusCode, http.StatusForbidden, body)
	}

	var apiErr api.Error
	if err := json.Unmarshal(body, &apiErr); err != nil {
		t.Fatalf("decode error: %v (body: %q)", err, body)
	}

	if apiErr.Code != api.CodeDenied {
		t.Errorf("error code = %q, want %q", apiErr.Code, api.CodeDenied)
	}
}
