package language_test

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"log/slog"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/app"
	"github.com/interfaces-lab/nyte/server/client"
	"github.com/interfaces-lab/nyte/server/connections"
)

// within is how long a test waits for a state it expects to see. A language
// server reads a whole module before its first answer.
const within = 60 * time.Second

type params = map[string]any

// start runs a server on a real socket and returns a client on it.
func start(t *testing.T) *client.Client {
	t.Helper()

	sockets, err := os.MkdirTemp("/tmp", "nl-") //nolint:usetesting // t.TempDir is too long for a Unix socket path.
	if err != nil {
		t.Fatal(err)
	}

	server, err := app.New(t.Context(), app.Options{Version: "test", Build: "test", Database: filepath.Join(t.TempDir(), "nyte.db"), Workspace: t.TempDir(), Stop: func() {}})
	if err != nil {
		t.Fatal(err)
	}

	socket := filepath.Join(sockets, "o")
	serving, stop := context.WithCancel(context.Background())
	served := make(chan error, 1)

	go func() {
		served <- connections.Serve(serving, server.API, slog.New(slog.DiscardHandler), connections.Socket{Path: socket, Caller: func(uint64) api.Caller { return api.Owner{} }})
	}()

	var owner *client.Client

	t.Cleanup(func() {
		if owner != nil {
			_ = owner.Close()
		}

		stop()

		if stopped := errors.Join(<-served, server.Close(), os.RemoveAll(sockets)); stopped != nil {
			t.Errorf("stopping the server: %v", stopped)
		}
	})

	for deadline := time.Now().Add(within); ; time.Sleep(time.Millisecond) {
		if owner, err = client.Dial(t.Context(), socket); err == nil {
			return owner
		}

		if time.Now().After(deadline) {
			t.Fatalf("the server never listened on %s: %v", socket, err)
		}
	}
}

func call[R any](t *testing.T, owner *client.Client, method string, input params) R {
	t.Helper()

	var got R

	if err := owner.Call(t.Context(), method, input, &got); err != nil {
		t.Fatalf("%s %v: %v", method, input, err)
	}

	return got
}

// follow opens a stream. Its events come on the channel.
func follow[E any](t *testing.T, owner *client.Client, method string, input params) <-chan E {
	t.Helper()

	events := make(chan E)
	ended := make(chan struct{})

	go func() {
		defer close(ended)

		_ = owner.Stream(t.Context(), method, input, func(event jsontext.Value) error {
			var got E

			if err := json.Unmarshal(event, &got); err != nil {
				return err
			}

			select {
			case events <- got:
				return nil
			case <-t.Context().Done():
				return t.Context().Err()
			}
		}, nil)
	}()

	t.Cleanup(func() { <-ended })

	return events
}

type position struct {
	Line      int `json:"line"`
	Character int `json:"character"`
}

type location struct {
	URI   string `json:"uri"`
	Range struct {
		Start position `json:"start"`
	} `json:"range"`
}

// TestALanguageServerAnswersForFilesAsTheirEditorsShareThem asks the real
// gopls about a small module: where a function is defined, on disk and in
// unsaved text, and what is wrong with a file before and after it is fixed.
func TestALanguageServerAnswersForFilesAsTheirEditorsShareThem(t *testing.T) {
	if _, err := exec.LookPath("gopls"); err != nil {
		t.Skip("this machine has no gopls")
	}

	dir, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}

	for name, text := range map[string]string{
		"go.mod":     "module example.com/m\n\ngo 1.24\n",
		"main.go":    "package main\n\nfunc main() {\n\tgreet()\n}\n",
		"greet.go":   "package main\n\n\nfunc greet() {}\n",
		"broken.go":  "package main\n\nvar count int = \"three\"\n",
		"notes.nope": "no server serves this\n",
	} {
		err = os.WriteFile(filepath.Join(dir, name), []byte(text), 0o644)
		if err != nil {
			t.Fatal(err)
		}
	}

	owner := start(t)
	uri := func(name string) string { return (&url.URL{Scheme: "file", Path: filepath.Join(dir, name)}).String() }

	definition := func(at position) location {
		t.Helper()

		answer := call[struct {
			Result []location `json:"result"`
		}](t, owner, "language.request", params{
			"folder": dir, "path": "main.go", "method": "textDocument/definition",
			"params": params{"textDocument": params{"uri": uri("main.go")}, "position": at},
		})

		if len(answer.Result) != 1 {
			t.Fatalf("textDocument/definition at %+v answered %+v, want one location", at, answer.Result)
		}

		return answer.Result[0]
	}

	if found := definition(position{Line: 3, Character: 2}); found.URI != uri("greet.go") || found.Range.Start.Line != 3 {
		t.Errorf("greet is defined at %+v, want line 3 of greet.go", found)
	}

	// The function moves up a line in text that is never saved, and the
	// server answers from that text.
	opened := follow[struct {
		Version int `json:"version"`
	}](t, owner, "documents.open", params{"folder": dir, "path": "greet.go"})

	call[jsontext.Value](t, owner, "documents.change", params{
		"folder": dir, "path": "greet.go", "version": (<-opened).Version,
		"changes": []params{{"text": "package main\n\nfunc greet() {}\n"}},
	})

	if found := definition(position{Line: 3, Character: 2}); found.Range.Start.Line != 2 {
		t.Errorf("with greet moved up in unsaved text, it is defined at %+v, want line 2", found)
	}

	onDisk, err := os.ReadFile(filepath.Join(dir, "greet.go"))
	if err != nil || !strings.Contains(string(onDisk), "\n\n\nfunc greet") {
		t.Fatalf("greet.go on disk is %q (%v), want it as it was written", onDisk, err)
	}

	type diagnosed struct {
		Diagnostics []struct {
			Range struct {
				Start position `json:"start"`
			} `json:"range"`
		} `json:"diagnostics"`
	}

	diagnostics := follow[diagnosed](t, owner, "language.diagnostics", params{"folder": dir, "path": "broken.go"})

	until := func(what string, wanted func(diagnosed) bool) {
		t.Helper()

		deadline := time.After(within)

		for {
			select {
			case event := <-diagnostics:
				if wanted(event) {
					return
				}
			case <-deadline:
				t.Fatalf("no event within %v with %s", within, what)
			}
		}
	}

	until("the type error on its line", func(event diagnosed) bool {
		return len(event.Diagnostics) > 0 && event.Diagnostics[0].Range.Start.Line == 2
	})

	err = os.WriteFile(filepath.Join(dir, "broken.go"), []byte("package main\n\nvar count int = 3\n"), 0o644)
	if err != nil {
		t.Fatal(err)
	}

	until("nothing wrong once the file is fixed", func(event diagnosed) bool { return len(event.Diagnostics) == 0 })

	status := call[struct {
		Servers []struct {
			Name  string `json:"name"`
			Root  string `json:"root"`
			State string `json:"state"`
		} `json:"servers"`
	}](t, owner, "language.status", params{"folder": dir, "path": "main.go"})

	if len(status.Servers) != 1 || status.Servers[0].Name != "gopls" || status.Servers[0].Root != dir || status.Servers[0].State != "ready" {
		t.Errorf("language.status of a Go file answered %+v, want gopls ready at %s", status.Servers, dir)
	}

	err = owner.Call(t.Context(), "language.request", params{"folder": dir, "path": "notes.nope", "method": "textDocument/hover", "params": params{}}, nil)
	if refusal, ok := errors.AsType[*api.Error](err); !ok || refusal.Code != api.CodeNotFound {
		t.Errorf("a request for a file no server serves answered %v, want not_found", err)
	}
}
