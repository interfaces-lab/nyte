package language_test

import (
	"bufio"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"
	"unicode/utf16"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/client"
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

	owner := nytetest.New(t).Owner()
	uri := func(name string) string { return (&url.URL{Scheme: "file", Path: filepath.Join(dir, name)}).String() }
	definition := func(at position) location {
		t.Helper()
		answer := owner.Call("language.request", params{
			"folder": dir, "path": "main.go", "method": "textDocument/definition",
			"params": params{"textDocument": params{"uri": uri("main.go")}, "position": at},
		}).Decode[struct {
			Result []location `json:"result"`
		}]("")
		if len(answer.Result) != 1 {
			t.Fatalf("textDocument/definition at %+v answered %+v, want one location", at, answer.Result)
		}
		return answer.Result[0]
	}

	if found := definition(position{Line: 3, Character: 2}); found.URI != uri("greet.go") || found.Range.Start.Line != 3 {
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

// TestMain runs the test binary as a language server when a test starts it
// as one: a server that is asked for diagnostics, as tsgo is, and never
// publishes them on its own, and that takes changes as edits.
func TestMain(m *testing.M) {
	if os.Getenv("NYTE_TEST_LANGUAGE_SERVER") == "pull" {
		servePulledDiagnostics(os.Stdin, os.Stdout)
		return
	}
	os.Exit(m.Run())
}

func servePulledDiagnostics(in io.Reader, out io.Writer) {
	type message struct {
		ID     jsontext.Value `json:"id,omitzero"`
		Method string         `json:"method"`
		Params struct {
			TextDocument struct {
				URI  string `json:"uri"`
				Text string `json:"text"`
			} `json:"textDocument"`
			ContentChanges []struct {
				Range *struct {
					Start position `json:"start"`
					End   position `json:"end"`
				} `json:"range"`
				Text string `json:"text"`
			} `json:"contentChanges"`
		} `json:"params"`
	}
	texts := map[string]string{}
	wholes := 0
	offset := func(text string, at position) int {
		lines := strings.SplitAfter(text, "\n")
		start := len(strings.Join(lines[:min(at.Line, len(lines))], ""))
		return start + len(string(utf16.Decode(utf16.Encode([]rune(text[start:]))[:at.Character])))
	}
	reader := bufio.NewReader(in)
	for {
		var length int
		for {
			header, err := reader.ReadString('\n')
			if err != nil {
				return
			}
			if header == "\r\n" {
				break
			}
			if value, ok := strings.CutPrefix(header, "Content-Length: "); ok {
				length, _ = strconv.Atoi(strings.TrimSpace(value))
			}
		}
		body := make([]byte, length)
		if _, err := io.ReadFull(reader, body); err != nil {
			return
		}
		var got message
		if err := json.Unmarshal(body, &got); err != nil {
			return
		}
		var result any
		switch got.Method {
		case "exit":
			return
		case "initialize":
			result = map[string]any{"capabilities": map[string]any{"textDocumentSync": map[string]any{"openClose": true, "change": 2}, "diagnosticProvider": map[string]any{}}}
		case "textDocument/didOpen":
			texts[got.Params.TextDocument.URI] = got.Params.TextDocument.Text
		case "textDocument/didChange":
			for _, change := range got.Params.ContentChanges {
				text := texts[got.Params.TextDocument.URI]
				if change.Range == nil {
					wholes++
					texts[got.Params.TextDocument.URI] = change.Text
					continue
				}
				texts[got.Params.TextDocument.URI] = text[:offset(text, change.Range.Start)] + change.Text + text[offset(text, change.Range.End):]
			}
		case "textDocument/diagnostic":
			items := []any{}
			for line, text := range strings.Split(texts[got.Params.TextDocument.URI], "\n") {
				if strings.Contains(text, "wrong") {
					at := map[string]int{"line": line, "character": 0}
					items = append(items, map[string]any{"range": map[string]any{"start": at, "end": at}, "message": fmt.Sprintf("wrong, after %d whole texts", wholes)})
				}
			}
			result = map[string]any{"kind": "full", "items": items}
		}
		if len(got.ID) == 0 {
			continue
		}
		reply, _ := json.Marshal(map[string]any{"jsonrpc": "2.0", "id": got.ID, "result": result})
		if _, err := fmt.Fprintf(out, "Content-Length: %d\r\n\r\n%s", len(reply), reply); err != nil {
			return
		}
	}
}

func TestDiagnosticsFollowUnsavedTextAnEditorSharesAfterTheyBegan(t *testing.T) {
	t.Parallel()
	dir := workspaceDir(t, nil)
	bin := filepath.Join(dir, "node_modules", ".bin")
	if err := os.MkdirAll(filepath.Join(dir, "app"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(bin, 0o755); err != nil {
		t.Fatal(err)
	}
	self, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	for name, text := range map[string]string{
		filepath.Join(bin, "gopls"):          "#!/bin/sh\nNYTE_TEST_LANGUAGE_SERVER=pull exec '" + self + "'\n",
		filepath.Join(dir, "app", "go.mod"):  "module example.com/app\n",
		filepath.Join(dir, "app", "main.go"): "package main\n",
	} {
		if err := os.WriteFile(name, []byte(text), 0o755); err != nil {
			t.Fatal(err)
		}
	}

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

	owner := nytetest.New(t).Owner()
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
	owner := nytetest.New(t).Owner()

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

	owner := nytetest.New(t).Owner()
	ctx, cancel := context.WithTimeout(t.Context(), 2*time.Second)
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
	if len(status.Servers) != 1 || status.Servers[0].State != language.StateFailed {
		t.Fatalf("language.status answered %+v, want failed", status.Servers)
	}
}
