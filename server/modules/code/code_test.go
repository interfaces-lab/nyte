package code_test

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/modules/code"
)

type params = nytetest.Params

type (
	referenced struct {
		References []code.Reference `json:"references"`
		Answer     code.Answer      `json:"answer"`
	}
	defined struct {
		Definitions []code.Location `json:"definitions"`
		Answer      code.Answer     `json:"answer"`
	}
	listed struct {
		Symbols []code.Symbol `json:"symbols"`
		Answer  code.Answer   `json:"answer"`
	}
	served struct {
		Providers []code.Provider `json:"providers"`
		Answer    code.Answer     `json:"answer"`
	}
)

func tree(t *testing.T, files map[string]string) string {
	t.Helper()
	dir, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	for name, text := range files {
		file := filepath.Join(dir, name)
		if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(file, []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	return dir
}

// packages is two packages under one root: lib declares host and a class,
// and exports host again from its index; app uses both, and declares a host
// of its own in another file.
var packages = map[string]string{
	"package.json":     "{}\n",
	"lib/package.json": "{}\n",
	"lib/host.ts":      "def host\nclass Box\n  def open\n  def shut\nuse host\n",
	"lib/index.ts":     "import host.ts\nalias host\n",
	"app/package.json": "{}\n",
	"app/main.ts":      "import ../lib/index.ts\nimport ../lib/host.ts\n  use host\nuse Box.open\n",
	"app/other.ts":     "def host\nuse host\n",
	"app/notes.ts":     "the host is only written about here\n",
	"docs/host.md":     "host\n",
}

func same(a, b code.Answer) bool {
	return a.State == b.State && a.Provider == b.Provider && a.Checked == b.Checked && a.Reason == b.Reason && slices.Equal(a.Unchecked, b.Unchecked)
}

func rows(references []code.Reference) []string {
	lines := make([]string, len(references))
	for i, r := range references {
		lines[i] = fmt.Sprintf("%s:%d:%d %s", r.Path, r.Line, r.Column, r.Text)
		if r.Declaration {
			lines[i] += " (declaration)"
		}
	}
	return lines
}

func TestReferencesListEveryUseInEveryPackageThatHasTheName(t *testing.T) {
	t.Parallel()
	dir := tree(t, packages)
	fakeServer(t, dir, "typescript-language-server")
	owner := nytetest.New(t).Owner()

	want := []string{
		"app/main.ts:3:7 use host",
		"lib/host.ts:1:5 def host (declaration)",
		"lib/host.ts:5:5 use host",
		"lib/index.ts:2:7 alias host",
	}
	first := owner.Call("code.references", params{"folder": dir, "symbol": "lib/host.ts:host"})
	got := first.Decode[referenced]("")
	if !slices.Equal(rows(got.References), want) {
		t.Errorf("the references to lib/host.ts:host are\n%s\nwant\n%s", strings.Join(rows(got.References), "\n"), strings.Join(want, "\n"))
	}
	checked := "typescript was shown every file in the folder with host in its text (5 files in 2 packages) before it answered textDocument/references for host; where it listed nothing (2 files), it was asked with textDocument/definition what the name is at each place it is written (3 places), which added 0 rows"
	if got.Answer.State != code.Complete || got.Answer.Provider != "typescript" || got.Answer.Checked != checked || got.Answer.Unchecked != nil {
		t.Errorf("the answer ends %+v, want it complete with\n%s", got.Answer, checked)
	}

	again := owner.Call("code.references", params{"folder": dir, "symbol": "lib/host.ts:host"})
	if a, b := string(first.JSON().Raw("")), string(again.JSON().Raw("")); a != b {
		t.Errorf("the same call answered\n%s\nand then\n%s", a, b)
	}

	// The use is the same symbol, addressed by where it is written.
	at := owner.Call("code.references", params{"folder": dir, "path": "app/main.ts", "line": 3, "column": 9}).Decode[referenced]("")
	if !slices.Equal(rows(at.References), want) {
		t.Errorf("the references to the name at app/main.ts:3:9 are\n%s\nwant\n%s", strings.Join(rows(at.References), "\n"), strings.Join(want, "\n"))
	}

	// The server alone, asked as an editor asks it with one file open, knows
	// only that file's package.
	alone := owner.Call("language.request", params{
		"folder": dir, "path": "lib/host.ts", "method": "textDocument/references",
		"params": params{"textDocument": params{"uri": "file://" + dir + "/lib/host.ts"}, "position": params{"line": 0, "character": 4}, "context": params{"includeDeclaration": true}},
	}).Decode[[]struct{}]("result")
	if len(alone) != 3 {
		t.Errorf("language.request found %d references with one file shown, want the 3 in lib", len(alone))
	}

	method := owner.Call("code.references", params{"folder": dir, "symbol": "Box.open"}).Decode[referenced]("")
	if want := []string{"app/main.ts:4:9 use Box.open", "lib/host.ts:3:7 def open (declaration)"}; !slices.Equal(rows(method.References), want) || method.Answer.State != code.Complete {
		t.Errorf("the references to Box.open are %q, %+v, want %q, complete", rows(method.References), method.Answer, want)
	}
}

func TestAUseTheServerLeftOutIsFoundByAskingWhereTheNameLeads(t *testing.T) {
	t.Parallel()
	dir := tree(t, packages)
	fakeServer(t, dir, "typescript-language-server", "NYTE_TEST_VIEWS=1")
	owner := nytetest.New(t).Owner()

	got := owner.Call("code.references", params{"folder": dir, "symbol": "lib/host.ts:host"}).Decode[referenced]("")
	want := []string{
		"app/main.ts:3:7 use host",
		"lib/host.ts:1:5 def host (declaration)",
		"lib/host.ts:5:5 use host",
		"lib/index.ts:2:7 alias host",
	}
	if !slices.Equal(rows(got.References), want) {
		t.Errorf("the references are\n%s\nwant\n%s", strings.Join(rows(got.References), "\n"), strings.Join(want, "\n"))
	}
	if got.Answer.State != code.Complete || !strings.HasSuffix(got.Answer.Checked, "where it listed nothing (3 files), it was asked with textDocument/definition what the name is at each place it is written (5 places), which added 1 row") {
		t.Errorf("the answer ends %+v, want it complete, with the use in app added by asking", got.Answer)
	}
}

func TestANameIsOneSymbolOrAnErrorThatListsThem(t *testing.T) {
	t.Parallel()
	for _, style := range []string{"nested", "flat"} {
		t.Run(style, func(t *testing.T) {
			t.Parallel()
			dir := tree(t, packages)
			var env []string
			if style == "flat" {
				env = []string{"NYTE_TEST_FLAT=1"}
			}
			fakeServer(t, dir, "typescript-language-server", env...)
			owner := nytetest.New(t).Owner()

			several := owner.Call("code.definition", params{"folder": dir, "symbol": "host"}).AssertCode(api.CodeBadRequest).Err()
			if want := "host names 2 symbols; address one with its file before the name, as path:host, or by path, line and column:\napp/other.ts:1:5 function host\nlib/host.ts:1:5 function host"; several == nil || several.Message != want {
				t.Errorf("a name two files declare is refused with %+v, want\n%s", several, want)
			}

			none := owner.Call("code.definition", params{"folder": dir, "symbol": "lib/host.ts:open"}).AssertCode(api.CodeNotFound).Err()
			if want := "no symbol is named open in lib/host.ts. Named open inside something else:\nlib/host.ts:3:7 method Box.open"; none == nil || none.Message != want {
				t.Errorf("a method addressed without its class is refused with %+v, want\n%s", none, want)
			}
			owner.Call("code.definition", params{"folder": dir, "symbol": "nowhere"}).AssertCode(api.CodeNotFound)
			owner.Call("code.definition", params{"folder": dir, "symbol": "lib/host.ts:host", "path": "lib/host.ts", "line": 1, "column": 5}).AssertCode(api.CodeBadRequest)
			owner.Call("code.definition", params{"folder": dir, "path": "lib/host.ts", "line": 3, "column": 1}).AssertCode(api.CodeBadRequest)

			// An export of the same name is not a second symbol: its definition
			// leads to the first.
			for _, symbol := range []string{"lib/host.ts:host", "lib/index.ts:host", "Box.open"} {
				found := owner.Call("code.definition", params{"folder": dir, "symbol": symbol}).Decode[defined]("")
				want := code.Location{Path: "lib/host.ts", Line: 1, Column: 5, Text: "def host"}
				if symbol == "Box.open" {
					want = code.Location{Path: "lib/host.ts", Line: 3, Column: 7, Text: "def open"}
				}
				if len(found.Definitions) != 1 || found.Definitions[0] != want || found.Answer.State != code.Complete {
					t.Errorf("%s is defined at %+v, %+v, want %+v, complete", symbol, found.Definitions, found.Answer, want)
				}
			}

			outline := owner.Call("code.symbols", params{"folder": dir, "path": "lib/host.ts"}).Decode[listed]("")
			want := []code.Symbol{
				{Path: "lib/host.ts", Line: 1, Column: 5, Text: "def host", Name: "host", Kind: "function"},
				{Path: "lib/host.ts", Line: 2, Column: 7, Text: "class Box", Name: "Box", Kind: "class"},
				{Path: "lib/host.ts", Line: 3, Column: 7, Text: "def open", Name: "open", Kind: "method", Container: "Box"},
				{Path: "lib/host.ts", Line: 4, Column: 7, Text: "def shut", Name: "shut", Kind: "method", Container: "Box"},
			}
			if !slices.Equal(outline.Symbols, want) || outline.Answer.State != code.Complete || outline.Answer.Checked != "typescript listed every symbol it reports in lib/host.ts (4 symbols)" {
				t.Errorf("the outline of lib/host.ts is\n%+v\n%+v\nwant\n%+v", outline.Symbols, outline.Answer, want)
			}

			search := owner.Call("code.symbols", params{"folder": dir, "query": "box.O"}).Decode[listed]("")
			if !slices.Equal(search.Symbols, want[2:3]) || search.Answer.State != code.Complete {
				t.Errorf("the symbols with box.O in their name are %+v, %+v, want Box.open alone", search.Symbols, search.Answer)
			}
			owner.Call("code.symbols", params{"folder": dir}).AssertCode(api.CodeBadRequest)
		})
	}
}

func TestUnsavedTextCounts(t *testing.T) {
	t.Parallel()
	dir := tree(t, packages)
	fakeServer(t, dir, "typescript-language-server")
	owner := nytetest.New(t).Owner()

	opened := owner.Watch("documents.open", params{"folder": dir, "path": "app/notes.ts"})
	owner.Call("documents.change", params{
		"folder": dir, "path": "app/notes.ts", "version": opened.Next().Decode[int]("version"),
		"changes": []params{{"text": "import ../lib/host.ts\nuse shut\n  use Box.shut\n"}},
	}).AssertOK()

	got := owner.Call("code.references", params{"folder": dir, "symbol": "Box.shut"}).Decode[referenced]("")
	if want := []string{"app/notes.ts:3:11 use Box.shut", "lib/host.ts:4:7 def shut (declaration)"}; !slices.Equal(rows(got.References), want) || got.Answer.State != code.Complete {
		t.Errorf("with a use in unsaved text, the references to Box.shut are %q, %+v, want %q, complete", rows(got.References), got.Answer, want)
	}
}

func TestAnAnswerSaysWhatItCouldNotCheck(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{
		"one/pyproject.toml": "",
		"one/thing.py":       "def thing\n",
		"two/pyproject.toml": "",
		"two/uses.py":        "import ../one/thing.py\nuse thing\n",
		"two/more.py":        "thing\n",
		"lib/package.json":   "{}\n",
		"lib/host.ts":        "def host\nuse host\n",
		"notes.nope":         "host\n",
	})
	fakeServer(t, dir, "basedpyright-langserver")
	fakeServer(t, dir, "typescript-language-server", "NYTE_TEST_LACKS=referencesProvider")
	owner := nytetest.New(t).Owner()

	// Python's server runs for a package, so it can't be shown another one.
	got := owner.Call("code.references", params{"folder": dir, "symbol": "one/thing.py:thing"}).Decode[referenced]("")
	if want := []string{"one/thing.py:1:5 def thing (declaration)"}; !slices.Equal(rows(got.References), want) {
		t.Errorf("the references are %q, want %q", rows(got.References), want)
	}
	unchecked := []code.Unchecked{{What: "two, with thing in the text of 2 files: two/more.py, two/uses.py", Why: "it is outside one, the root pyright runs for, so pyright can't be shown it"}}
	if got.Answer.State != code.Partial || !slices.Equal(got.Answer.Unchecked, unchecked) {
		t.Errorf("the answer ends %+v, want it partial, without\n%+v", got.Answer, unchecked)
	}

	lacking := owner.Call("code.references", params{"folder": dir, "symbol": "lib/host.ts:host"}).Decode[referenced]("")
	if want := (code.Answer{State: code.Unavailable, Provider: "typescript", Reason: "typescript does not offer textDocument/references: it has no referencesProvider"}); len(lacking.References) > 0 || !same(lacking.Answer, want) {
		t.Errorf("references from a server without them answer %+v, want %+v", lacking, want)
	}
	if offered := owner.Call("code.definition", params{"folder": dir, "symbol": "lib/host.ts:host"}).Decode[defined](""); len(offered.Definitions) != 1 || offered.Answer.State != code.Complete {
		t.Errorf("the same server's definition answers %+v, want one place, complete", offered)
	}

	unserved := owner.Call("code.symbols", params{"folder": dir, "path": "notes.nope"}).Decode[listed]("")
	if unserved.Answer.State != code.Unavailable || unserved.Answer.Provider != "" || unserved.Answer.Reason != "no language server serves notes.nope" {
		t.Errorf("the outline of a file no server serves answers %+v, want unavailable", unserved.Answer)
	}

	status := owner.Call("code.status", params{"folder": dir}).Decode[served]("")
	want := []code.Provider{
		{Name: "pyright", State: "ready", Root: filepath.Join(dir, "one"), Files: 3, Offers: []string{"definition", "references", "symbols"}},
		{Name: "typescript", State: "ready", Root: filepath.Join(dir, "lib"), Files: 1, Offers: []string{"definition", "symbols"}, Lacks: []string{"references"}},
	}
	if !slices.EqualFunc(status.Providers, want, func(a, b code.Provider) bool {
		return a.Name == b.Name && a.State == b.State && a.Root == b.Root && a.Files == b.Files && slices.Equal(a.Offers, b.Offers) && slices.Equal(a.Lacks, b.Lacks)
	}) || status.Answer.State != code.Complete {
		t.Errorf("the folder's providers are\n%+v\n%+v\nwant\n%+v", status.Providers, status.Answer, want)
	}
	one := owner.Call("code.status", params{"folder": dir, "path": "lib/host.ts"}).Decode[served]("")
	if len(one.Providers) != 1 || one.Providers[0].Name != "typescript" || !slices.Equal(one.Providers[0].Lacks, []string{"references"}) {
		t.Errorf("the provider of lib/host.ts is %+v, want typescript without references", one.Providers)
	}
}

func TestAnOperationAServerRegistersLaterIsOffered(t *testing.T) {
	t.Parallel()
	dir := tree(t, packages)
	fakeServer(t, dir, "typescript-language-server", "NYTE_TEST_LACKS=referencesProvider", "NYTE_TEST_REGISTERS=textDocument/references")
	owner := nytetest.New(t).Owner()

	status := owner.Call("code.status", params{"folder": dir, "path": "lib/host.ts"}).Decode[served]("")
	if len(status.Providers) != 1 || !slices.Equal(status.Providers[0].Offers, []string{"definition", "references", "symbols"}) || status.Providers[0].Lacks != nil {
		t.Errorf("the provider is %+v, want it to offer references, which it registered", status.Providers)
	}
	if got := owner.Call("code.references", params{"folder": dir, "symbol": "Box.open"}).Decode[referenced](""); len(got.References) != 2 || got.Answer.State != code.Complete {
		t.Errorf("the references to Box.open are %+v, want two, complete", got)
	}
}

// TestTypeScriptAnswersForEveryPackageOfAWorkspace runs the TypeScript server
// this repository installs, when it is installed.
func TestTypeScriptAnswersForEveryPackageOfAWorkspace(t *testing.T) {
	t.Parallel()
	tsc, err := filepath.Abs("../../../node_modules/.bin/tsc")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(tsc); err != nil {
		t.Skip("this checkout has no node_modules/.bin/tsc")
	}
	if _, err := exec.LookPath("node"); err != nil {
		t.Skip("this machine has no node")
	}
	config := `{"compilerOptions": {"strict": true, "module": "esnext", "moduleResolution": "bundler", "allowImportingTsExtensions": true, "noEmit": true}, "include": ["src/**/*.ts"]}` + "\n"
	dir := tree(t, map[string]string{
		"package.json":      "{\"private\": true}\n",
		"lib/package.json":  "{\"name\": \"lib\"}\n",
		"lib/tsconfig.json": config,
		"lib/src/host.ts":   "export function makeHost(): number {\n  return 1;\n}\n",
		"lib/src/index.ts":  "export { makeHost } from \"./host.ts\";\n",
		"app/package.json":  "{\"name\": \"app\"}\n",
		"app/tsconfig.json": config,
		"app/src/main.ts":   "import { makeHost } from \"../../lib/src/index.ts\";\n\nexport const made = makeHost();\n",
		// No project includes this file.
		"app/scripts/tool.ts": "import { makeHost } from \"../../lib/src/host.ts\";\n\nmakeHost();\n",
		"app/src/notes.ts":    "// makeHost is only written about here.\nexport const note = \"makeHost\";\n",
	})
	fakeServer(t, dir, "tsc")
	if err := os.WriteFile(filepath.Join(dir, "node_modules", ".bin", "tsc"), []byte("#!/bin/sh\nexec '"+tsc+"' \"$@\"\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	owner := nytetest.New(t).Owner()

	status := owner.Call("code.status", params{"folder": dir, "path": "lib/src/host.ts"}).Decode[served]("")
	if len(status.Providers) != 1 || status.Providers[0].State != "ready" {
		t.Skipf("the TypeScript server here doesn't start: %+v", status.Providers)
	}
	if status.Providers[0].Root != dir || !slices.Equal(status.Providers[0].Offers, []string{"definition", "references", "symbols"}) {
		t.Errorf("the provider of lib/src/host.ts is %+v, want it at the workspace's root, offering each operation", status.Providers[0])
	}

	got := owner.Call("code.references", params{"folder": dir, "symbol": "makeHost"}).Decode[referenced]("")
	want := []string{
		"app/scripts/tool.ts:1:10 import { makeHost } from \"../../lib/src/host.ts\";",
		"app/scripts/tool.ts:3:1 makeHost();",
		"app/src/main.ts:1:10 import { makeHost } from \"../../lib/src/index.ts\";",
		"app/src/main.ts:3:21 export const made = makeHost();",
		"lib/src/host.ts:1:17 export function makeHost(): number { (declaration)",
		"lib/src/index.ts:1:10 export { makeHost } from \"./host.ts\";",
	}
	if !slices.Equal(rows(got.References), want) || got.Answer.State != code.Complete || got.Answer.Provider != "typescript" {
		t.Errorf("the references to makeHost are\n%s\n%+v\nwant, complete,\n%s", strings.Join(rows(got.References), "\n"), got.Answer, strings.Join(want, "\n"))
	}
}

// It takes the language servers off PATH with t.Setenv, so it can't run beside the others.
func TestAFileWhoseServerIsNotInstalledIsUnavailableWithWhatToInstall(t *testing.T) {
	dir := tree(t, map[string]string{"thing.py": "def thing\n", "main.rs": "fn main() {}\n"})
	t.Setenv("PATH", t.TempDir())
	owner := nytetest.New(t).Owner()

	for path, want := range map[string]code.Answer{
		"thing.py": {State: code.Unavailable, Provider: "pyright", Reason: "thing.py needs a language server that isn't installed: install basedpyright-langserver or pyright-langserver"},
		"main.rs":  {State: code.Unavailable, Provider: "rust-analyzer", Reason: "main.rs needs a language server that isn't installed: install rust-analyzer"},
	} {
		for _, method := range []string{"code.references", "code.definition"} {
			got := owner.Call(method, params{"folder": dir, "path": path, "line": 1, "column": 5}).Decode[struct {
				Answer code.Answer `json:"answer"`
			}]("")
			if !same(got.Answer, want) {
				t.Errorf("%s in %s answers %+v, want %+v", method, path, got.Answer, want)
			}
		}
	}
	status := owner.Call("code.status", params{"folder": dir, "path": "thing.py"}).Decode[served]("")
	if len(status.Providers) != 1 || status.Providers[0].State != "missing" || status.Providers[0].Message != "thing.py needs a language server that isn't installed: install basedpyright-langserver or pyright-langserver" {
		t.Errorf("the provider of thing.py is %+v, want pyright missing with what to install", status.Providers)
	}
}

func TestGoplsAnswersForEveryModuleOfAWorkspace(t *testing.T) {
	t.Parallel()
	if _, err := exec.LookPath("gopls"); err != nil {
		t.Skip("this machine has no gopls")
	}
	dir := tree(t, map[string]string{
		"go.work":           "go 1.24\n\nuse (\n\t./lib\n\t./app\n)\n",
		"lib/go.mod":        "module example.com/lib\n\ngo 1.24\n",
		"lib/lib.go":        "package lib\n\ntype Host struct{}\n\nfunc (h *Host) Serve() {}\n\nfunc Serve() { new(Host).Serve() }\n",
		"lib/lib_plan9.go":  "package lib\n\nfunc onPlan9() { new(Host).Serve() }\n",
		"app/go.mod":        "module example.com/app\n\ngo 1.24\n\nrequire example.com/lib v0.0.0\n",
		"app/main.go":       "package main\n\nimport \"example.com/lib\"\n\nfunc main() {\n\tvar h lib.Host\n\th.Serve()\n\tlib.Serve()\n}\n",
		"app/notes/note.go": "package notes\n\n// Serve is only written about here.\n",
	})
	owner := nytetest.New(t).Owner()

	got := owner.Call("code.references", params{"folder": dir, "symbol": "Host.Serve"}).Decode[referenced]("")
	want := []string{
		"app/main.go:7:4 h.Serve()",
		"lib/lib.go:5:16 func (h *Host) Serve() {} (declaration)",
		"lib/lib.go:7:26 func Serve() { new(Host).Serve() }",
		"lib/lib_plan9.go:3:28 func onPlan9() { new(Host).Serve() }",
	}
	if !slices.Equal(rows(got.References), want) || got.Answer.State != code.Complete || got.Answer.Provider != "gopls" {
		t.Errorf("the references to Host.Serve are\n%s\n%+v\nwant, complete,\n%s", strings.Join(rows(got.References), "\n"), got.Answer, strings.Join(want, "\n"))
	}

	status := owner.Call("code.status", params{"folder": dir, "path": "app/main.go"}).Decode[served]("")
	if len(status.Providers) != 1 || status.Providers[0].Root != dir || !slices.Equal(status.Providers[0].Offers, []string{"definition", "references", "symbols"}) {
		t.Errorf("the provider of app/main.go is %+v, want gopls for the whole workspace, offering each operation", status.Providers)
	}
}
