package language_test

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/client"
	"github.com/interfaces-lab/nyte/server/internal/lsptest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/modules/language"
)

type params = nytetest.Params

func workspaceDir(t *testing.T, files map[string]string) string {
	t.Helper()
	dir, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	for name, text := range files {
		writeFile(t, dir, name, text)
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

	owner := nytetest.Trusting(t)
	definition := func(at position) location {
		t.Helper()
		answer := owner.Call("language.request", params{
			"folder": dir, "path": "main.go", "method": "textDocument/definition",
			"params": params{"textDocument": params{"uri": fileURL(dir, "main.go")}, "position": at},
		}).Decode[struct {
			Result []location `json:"result"`
		}]("")
		if len(answer.Result) != 1 {
			t.Fatalf("textDocument/definition at %+v answered %+v, want one location", at, answer.Result)
		}
		return answer.Result[0]
	}

	if found := definition(position{Line: 3, Character: 2}); found.URI != fileURL(dir, "greet.go") || found.Range.Start.Line != 3 {
		t.Errorf("greet is defined at %+v, want line 3 of greet.go", found)
	}

	opened := owner.Watch("documents.open", params{"folder": dir, "path": "greet.go"})
	owner.Call("documents.change", params{
		"folder": dir, "path": "greet.go", "version": opened.Next().Decode[int]("version"),
		"changes": []params{{"text": "package main\n\nfunc greet() {}\n"}},
	}).AssertOK()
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
	diagnostics := owner.Watch("language.diagnostics", params{"folder": dir, "path": "broken.go"})
	diagnostics.Until(func(snapshot *nytetest.JSON) bool {
		event := snapshot.Decode[diagnosed]("")
		return len(event.Diagnostics) > 0 && event.Diagnostics[0].Range.Start.Line == 2
	})
	if err := os.WriteFile(filepath.Join(dir, "broken.go"), []byte("package main\n\nvar count int = 3\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	diagnostics.Until(func(snapshot *nytetest.JSON) bool { return len(snapshot.Decode[diagnosed]("").Diagnostics) == 0 })

	status := owner.Call("language.status", params{"folder": dir, "path": "main.go"}).Decode[struct {
		Servers []language.Status `json:"servers"`
	}]("")
	if len(status.Servers) != 1 || status.Servers[0].Name != "gopls" || status.Servers[0].Root != dir || status.Servers[0].State != language.StateReady {
		t.Errorf("language.status of a Go file answered %+v, want gopls ready at %s", status.Servers, dir)
	}

	owner.Call("language.request", params{"folder": dir, "path": "notes.nope", "method": "textDocument/hover", "params": params{}}).AssertCode(api.CodeNotFound)
}

func TestMain(m *testing.M) {
	if os.Getenv("NYTE_TEST_LANGUAGE_SERVER") == "scripted" {
		serveScripted(os.Stdin, os.Stdout)
		return
	}
	if lsptest.Served() {
		return
	}
	os.Exit(m.Run())
}

func TestDiagnosticsFollowUnsavedTextAnEditorSharesAfterTheyBegan(t *testing.T) {
	t.Parallel()
	dir := workspaceDir(t, map[string]string{"app/go.mod": "module example.com/app\n", "app/main.go": "package main\n"})
	scriptedServer(t, dir, "gopls", nil)

	type said struct {
		Diagnostics []struct {
			Range struct {
				Start position `json:"start"`
			} `json:"range"`
			Message string `json:"message"`
		} `json:"diagnostics"`
	}
	wrong := func(lines []int, message string) func(*nytetest.JSON) bool {
		return func(snapshot *nytetest.JSON) bool {
			var got []int
			for _, diagnostic := range snapshot.Decode[said]("").Diagnostics {
				if diagnostic.Message != message {
					return false
				}
				got = append(got, diagnostic.Range.Start.Line)
			}
			return slices.Equal(got, lines)
		}
	}

	owner := nytetest.Trusting(t)
	diagnostics := owner.Watch("language.diagnostics", params{"folder": dir, "path": "app/main.go"})
	diagnostics.Until(wrong(nil, ""))

	at := params{"folder": dir, "path": "app/main.go"}
	change := func(version int, changes ...params) {
		owner.Call("documents.change", params{"folder": dir, "path": "app/main.go", "version": version, "changes": changes}).AssertOK()
	}
	change(1, params{"text": "package main\n\nvar wrong = 1\n"})
	diagnostics.Until(wrong([]int{2}, "wrong, after 1 whole texts"))

	change(2, params{"range": params{"start": params{"line": 2, "character": 4}, "end": params{"line": 2, "character": 9}}, "text": "right"})
	change(3, params{"range": params{"start": params{"line": 3, "character": 0}, "end": params{"line": 3, "character": 0}}, "text": "// 😀 wrong\n"}, params{"range": params{"start": params{"line": 3, "character": 3}, "end": params{"line": 3, "character": 5}}, "text": "smile"})
	diagnostics.Until(wrong([]int{3}, "wrong, after 1 whole texts"))
	if text := owner.Call("documents.read", at).Decode[string]("text"); text != "package main\n\nvar right = 1\n// smile wrong\n" {
		t.Fatalf("the document holds %q", text)
	}

	owner.Call("documents.reload", at).AssertOK()
	diagnostics.Until(wrong(nil, ""))
}

func TestTokensTellAPackageFromATypeAndAParameterFromAField(t *testing.T) {
	t.Parallel()
	if _, err := exec.LookPath("gopls"); err != nil {
		t.Skip("this machine has no gopls")
	}

	source := "package main\n\nimport \"strings\"\n\ntype box struct{ label string }\n\nfunc wrap(name string) box {\n\treturn box{label: strings.ToUpper(name)}\n}\n"
	dir := workspaceDir(t, map[string]string{"go.mod": "module example.com/m\n\ngo 1.24\n", "main.go": source})
	owner := nytetest.Trusting(t)

	answer := owner.Call("language.tokens", params{"folder": dir, "path": "main.go"}).Decode[struct {
		Types     []string `json:"types"`
		Modifiers []string `json:"modifiers"`
		Data      []int    `json:"data"`
	}]("")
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

	owner := nytetest.Trusting(t)
	ctx, cancel := context.WithTimeout(t.Context(), 15*time.Second)
	defer cancel()

	raw, err := client.Dial(ctx, owner.Socket())
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = raw.Close() }()
	err = raw.Call(ctx, "language.request", params{"folder": dir, "path": "main.go", "method": "textDocument/hover", "params": params{}}, nil)
	if err == nil || errors.Is(err, context.DeadlineExceeded) || !strings.Contains(err.Error(), "not a header") {
		t.Fatalf("language.request against malformed server answered %v, want prompt error naming bad header", err)
	}

	status := owner.Call("language.status", params{"folder": dir, "path": "main.go"}).Decode[struct {
		Servers []language.Status `json:"servers"`
	}]("")
	if len(status.Servers) != 1 || status.Servers[0].State != language.StateFailed || !strings.Contains(status.Servers[0].Message, "not a header") {
		t.Fatalf("language.status answered %+v, want failed, and why", status.Servers)
	}
}
