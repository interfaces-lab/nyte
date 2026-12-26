package connections_test

import (
	"encoding/json/v2"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/connections"
	"github.com/interfaces-lab/nyte/server/internal/webui"
)

var webUI = map[string]http.Handler{
	"GET /": webui.Handler(fstest.MapFS{"index.html": &fstest.MapFile{Data: []byte("<!doctype html><html></html>")}}),
}

func doRequest(t *testing.T, client *http.Client, targetURL string, headers map[string]string) (int, http.Header, string) {
	t.Helper()

	req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, targetURL, http.NoBody)
	if err != nil {
		t.Fatal(err)
	}

	for key, val := range headers {
		req.Header.Set(key, val)
	}

	resp, err := client.Do(req)
	if err != nil {
		t.Fatal(err)
	}

	defer func() { _ = resp.Body.Close() }()

	body, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatal(err)
	}

	return resp.StatusCode, resp.Header, string(body)
}

func assertDenied(t *testing.T, status int, body string) {
	t.Helper()

	if status != http.StatusForbidden {
		t.Fatalf("status = %d, want 403; body = %q", status, body)
	}

	var err api.Error
	if err := json.Unmarshal([]byte(body), &err); err != nil {
		t.Fatalf("expected JSON api.Error, got %q (%v)", body, err)
	}

	if err.Code != api.CodeDenied {
		t.Errorf("error code = %q, want %q", err.Code, api.CodeDenied)
	}
}

func assertWebUIHTML(t *testing.T, status int, header http.Header, body string) {
	t.Helper()

	if status != http.StatusOK {
		t.Fatalf("status = %d, want 200; body = %q", status, body)
	}

	if ct := header.Get("Content-Type"); !strings.HasPrefix(ct, "text/html") {
		t.Errorf("Content-Type = %q, want text/html", ct)
	}

	if cc := header.Get("Cache-Control"); cc != "no-cache" {
		t.Errorf("Cache-Control = %q, want no-cache", cc)
	}

	if nosniff := header.Get("X-Content-Type-Options"); nosniff != "nosniff" {
		t.Errorf("X-Content-Type-Options = %q, want nosniff", nosniff)
	}

	if !strings.Contains(strings.ToLower(body), "<html") {
		t.Errorf("body = %q, want HTML document", body)
	}
}

func TestWebUILocalOwnerAndAPI(t *testing.T) {
	t.Parallel()

	socket := serveRoutes(t, connections.Owner, slog.New(slog.DiscardHandler), webUI,
		api.Define("test.echo", "Say it back.", echo),
	)
	client := connections.Client(socket)

	t.Run("owner gets web UI at root", func(t *testing.T) {
		t.Parallel()

		status, header, body := doRequest(t, client, "http://nyte/", nil)
		assertWebUIHTML(t, status, header, body)
	})

	t.Run("local socket refuses Origin header", func(t *testing.T) {
		t.Parallel()

		status, _, body := doRequest(t, client, "http://nyte/", map[string]string{"Origin": "http://nyte"})
		if status != http.StatusForbidden {
			t.Errorf("GET / with Origin on local socket answered %d %q, want 403", status, body)
		}
	})
}

func TestWebUILocalEngineIsRefused(t *testing.T) {
	t.Parallel()

	socket := serveRoutes(t, connections.Engine, slog.New(slog.DiscardHandler), webUI)
	status, _, body := doRequest(t, connections.Client(socket), "http://nyte/", nil)
	assertDenied(t, status, body)
}

func TestWebUITailnetAccessAndOrigin(t *testing.T) {
	t.Parallel()

	registry := api.NewRegistry(api.Define("test.echo", "Say it back.", echo))
	admit := func(r *http.Request, _ uint64) (api.Caller, error) {
		switch r.Header.Get("X-Test-Peer") {
		case "owner":
			return api.Owner{Device: &api.Device{Key: "nodekey:phone", Name: "phone", Login: "ada@example.com"}}, nil
		case "stranger":
			return api.Stranger{Device: &api.Device{Key: "nodekey:stranger", Name: "stranger"}}, nil
		default:
			return nil, errors.New("unknown tailnet peer")
		}
	}

	handler := connections.NewHandler(t.Context(), registry, slog.New(slog.DiscardHandler), admit, webUI)
	srv := httptest.NewServer(handler)
	t.Cleanup(func() {
		srv.Close()
		handler.Wait()
	})

	t.Run("unpaired stranger is refused", func(t *testing.T) {
		t.Parallel()

		status, _, body := doRequest(t, srv.Client(), srv.URL+"/", map[string]string{"X-Test-Peer": "stranger"})
		assertDenied(t, status, body)
	})

	t.Run("cross-origin request from paired owner is refused", func(t *testing.T) {
		t.Parallel()

		status, _, body := doRequest(t, srv.Client(), srv.URL+"/", map[string]string{
			"X-Test-Peer": "owner",
			"Origin":      "https://evil.example",
		})
		assertDenied(t, status, body)
	})

	t.Run("same-origin request from paired owner succeeds", func(t *testing.T) {
		t.Parallel()

		status, header, body := doRequest(t, srv.Client(), srv.URL+"/", map[string]string{
			"X-Test-Peer": "owner",
			"Origin":      srv.URL,
		})
		assertWebUIHTML(t, status, header, body)
	})
}
