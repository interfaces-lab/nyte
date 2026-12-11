package language_test

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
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
	"github.com/interfaces-lab/nyte/server/language"
)

const within = 60 * time.Second

type params = map[string]any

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
		served <- connections.Serve(serving, server.API, slog.New(slog.DiscardHandler), connections.Socket{Path: socket, Admit: connections.Owner})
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

func workspaceDir(t *testing.T, files map[string]string) string {
	t.Helper()
	dir, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	for name, text := range files {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	return dir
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

func TestALanguageServerAnswersForFilesAsTheirEditorsShareThem(t *testing.T) {
	t.Parallel()
	if _, err := exec.LookPath("gopls"); err != nil {
		t.Skip("this machine has no gopls")
	}

	dir := workspaceDir(t, map[string]string{
		"go.mod":     "module example.com/m\n\ngo 1.24\n",
		"main.go":    "package main\n\nfunc main() {\n\tgreet()\n}\n",
		"greet.go":   "package main\n\n\nfunc greet() {}\n",
		"broken.go":  "package main\n\nvar count int = \"three\"\n",
		"notes.nope": "no server serves this\n",
	})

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
	if onDisk, err := os.ReadFile(filepath.Join(dir, "greet.go")); err != nil || !strings.Contains(string(onDisk), "\n\n\nfunc greet") {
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
	if err := os.WriteFile(filepath.Join(dir, "broken.go"), []byte("package main\n\nvar count int = 3\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	until("nothing wrong once the file is fixed", func(event diagnosed) bool { return len(event.Diagnostics) == 0 })

	status := call[struct {
		Servers []language.Status `json:"servers"`
	}](t, owner, "language.status", params{"folder": dir, "path": "main.go"})
	if len(status.Servers) != 1 || status.Servers[0].Name != "gopls" || status.Servers[0].Root != dir || status.Servers[0].State != language.StateReady {
		t.Errorf("language.status of a Go file answered %+v, want gopls ready at %s", status.Servers, dir)
	}

	err := owner.Call(t.Context(), "language.request", params{"folder": dir, "path": "notes.nope", "method": "textDocument/hover", "params": params{}}, nil)
	if refusal, ok := errors.AsType[*api.Error](err); !ok || refusal.Code != api.CodeNotFound {
		t.Errorf("a request for a file no server serves answered %v, want not_found", err)
	}
}

func TestTokensTellAPackageFromATypeAndAParameterFromAField(t *testing.T) {
	t.Parallel()
	if _, err := exec.LookPath("gopls"); err != nil {
		t.Skip("this machine has no gopls")
	}

	source := "package main\n\nimport \"strings\"\n\ntype box struct{ label string }\n\nfunc wrap(name string) box {\n\treturn box{label: strings.ToUpper(name)}\n}\n"
	dir := workspaceDir(t, map[string]string{"go.mod": "module example.com/m\n\ngo 1.24\n", "main.go": source})
	owner := start(t)

	answer := call[struct {
		Types     []string `json:"types"`
		Modifiers []string `json:"modifiers"`
		Data      []int    `json:"data"`
	}](t, owner, "language.tokens", params{"folder": dir, "path": "main.go"})
	if len(answer.Data)%5 != 0 || len(answer.Data) == 0 {
		t.Fatalf("language.tokens answered %d numbers, want a nonzero multiple of five", len(answer.Data))
	}

	lines := strings.Split(source, "\n")
	got := map[string]string{}
	line, character := 0, 0
	for i := 0; i < len(answer.Data); i += 5 {
		if answer.Data[i] > 0 {
			line, character = line+answer.Data[i], 0
		}
		character += answer.Data[i+1]
		name := lines[line][character : character+answer.Data[i+2]]
		got[fmt.Sprintf("%d:%s", line, name)] = answer.Types[answer.Data[i+3]]
	}
	for at, want := range map[string]string{
		"7:strings": "namespace",
		"7:ToUpper": "function",
		"6:name":    "parameter",
		"6:box":     "type",
		"7:label":   "property",
	} {
		if got[at] != want {
			t.Errorf("the token %s is %q, want %q; every token: %v", at, got[at], want, got)
		}
	}
}

func TestAMalformedLanguageServerFailsPromptly(t *testing.T) {
	t.Parallel()
	dir := workspaceDir(t, map[string]string{"main.go": "package main\n"})
	bin := filepath.Join(dir, "node_modules", ".bin")
	if err := os.MkdirAll(bin, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(bin, "gopls"), []byte("#!/bin/sh\necho 'not a header'\nexec cat\n"), 0o755); err != nil {
		t.Fatal(err)
	}

	owner := start(t)
	ctx, cancel := context.WithTimeout(t.Context(), 2*time.Second)
	defer cancel()

	err := owner.Call(ctx, "language.request", params{"folder": dir, "path": "main.go", "method": "textDocument/hover", "params": params{}}, nil)
	if err == nil || errors.Is(err, context.DeadlineExceeded) || !strings.Contains(err.Error(), "not a header") {
		t.Fatalf("language.request against malformed server answered %v, want prompt error naming bad header", err)
	}

	status := call[struct {
		Servers []language.Status `json:"servers"`
	}](t, owner, "language.status", params{"folder": dir, "path": "main.go"})
	if len(status.Servers) != 1 || status.Servers[0].State != language.StateFailed {
		t.Fatalf("language.status answered %+v, want failed", status.Servers)
	}
}
