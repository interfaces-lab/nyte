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

type checked struct {
	Diagnostics []code.Diagnostic `json:"diagnostics"`
	Counts      code.Counts       `json:"counts"`
	Checkers    []code.Checker    `json:"checkers"`
	Answer      code.Answer       `json:"answer"`
}

// found writes each finding on a line, with the first line of its message.
func (c checked) found() []string {
	lines := make([]string, len(c.Diagnostics))
	for i, d := range c.Diagnostics {
		message, _, _ := strings.Cut(d.Message, "\n")
		lines[i] = fmt.Sprintf("%s:%d:%d %s %s %s: %s | %s", d.Path, d.Line, d.Column, d.Severity, d.Source, d.Code, message, d.Text)
	}
	return lines
}

// breaks is a root where a use in app is of what lib no longer declares.
var breaks = map[string]string{
	"package.json":   "{}\n",
	"lib/host.ts":    "def host\n",
	"app/main.ts":    "import ../lib/host.ts\nuse host\nuse gone\nnote tidy this\nwarn slow\n",
	"app/notes.ts":   "nothing is used here\n",
	"docs/readme.md": "words\n",
}

func TestACheckOfAFolderFindsWhatACheckOfAFileDoesNot(t *testing.T) {
	t.Parallel()
	dir := tree(t, breaks)
	fakeServer(t, dir, "typescript-language-server")
	owner := nytetest.New(t).Owner()
	check := func(with params) checked {
		t.Helper()
		with["folder"] = dir
		return owner.Call("code.check", with).Decode[checked]("")
	}
	typescript := func(checked string) code.Answer {
		return code.Answer{State: code.Complete, Provider: "typescript", Checked: checked}
	}

	file := check(params{"paths": []string{"lib/host.ts"}})
	if len(file.Diagnostics) != 0 || file.Counts != (code.Counts{}) || !slices.Equal(file.Checkers, []code.Checker{{Name: "typescript", Files: 1}}) || !same(file.Answer, typescript("1 file")) {
		t.Errorf("a check of the file that was edited answers %+v, want it clean and complete", file)
	}

	first := owner.Call("code.check", params{"folder": dir})
	folder := first.Decode[checked]("")
	if want := []string{"app/main.ts:3:5 error fake undefined: undefined: gone | use gone"}; !slices.Equal(folder.found(), want) {
		t.Errorf("a check of the folder finds\n%s\nwant\n%s", strings.Join(folder.found(), "\n"), strings.Join(want, "\n"))
	}
	if folder.Counts != (code.Counts{Errors: 1, Warnings: 1, Hints: 1}) || !slices.Equal(folder.Checkers, []code.Checker{{Name: "typescript", Files: 3}}) || !same(folder.Answer, typescript("3 files")) {
		t.Errorf("a check of the folder counts %+v with %+v and ends %+v, want 1 error, 1 warning and 1 hint in 3 files, complete", folder.Counts, folder.Checkers, folder.Answer)
	}
	again := owner.Call("code.check", params{"folder": dir})
	if a, b := string(first.JSON().Raw("")), string(again.JSON().Raw("")); a != b {
		t.Errorf("the same call answered\n%s\nand then\n%s", a, b)
	}

	all := check(params{"severity": "hint"})
	want := []string{
		"app/main.ts:3:5 error fake undefined: undefined: gone | use gone",
		"app/main.ts:4:1 hint fake noted: tidy this | note tidy this",
		"app/main.ts:5:1 warning fake warned: slow | warn slow",
	}
	if !slices.Equal(all.found(), want) || all.Counts != folder.Counts {
		t.Errorf("with every severity listed, the folder has\n%s\n%+v\nwant\n%s", strings.Join(all.found(), "\n"), all.Counts, strings.Join(want, "\n"))
	}
	if warnings := check(params{"severity": "warning"}); len(warnings.Diagnostics) != 2 {
		t.Errorf("down to warnings, the folder has %q, want the error and the warning", warnings.found())
	}

	clean := owner.Call("code.check", params{"folder": dir, "paths": []string{"lib", "app/notes.ts"}})
	if got := clean.Decode[checked](""); len(got.Diagnostics) != 0 || !same(got.Answer, typescript("2 files")) || !strings.Contains(string(clean.JSON().Raw("")), `"diagnostics":[]`) {
		t.Errorf("a check of what is clean answers %s, want no rows, complete", clean.JSON().Raw(""))
	}

	// Text an editor has not saved is checked as it is.
	document := owner.Watch("documents.open", params{"folder": dir, "path": "app/notes.ts"})
	owner.Call("documents.change", params{
		"folder": dir, "path": "app/notes.ts", "version": document.Next().Decode[int]("version"),
		"changes": []params{{"text": "use missing\n"}},
	}).AssertOK()
	if unsaved := check(params{"paths": []string{"app/notes.ts"}}); !slices.Equal(unsaved.found(), []string{"app/notes.ts:1:5 error fake undefined: undefined: missing | use missing"}) {
		t.Errorf("a check of unsaved text finds %q, want the use of what nothing declares", unsaved.found())
	}

	// What no checker covers is named when it was asked for.
	for path, why := range map[string]string{"docs/readme.md": "no language server serves it", "docs": "no language server serves a file in it"} {
		got := check(params{"paths": []string{path, "lib"}})
		if got.Answer.State != code.Partial || !slices.Equal(got.Answer.Unchecked, []code.Unchecked{{What: path, Why: why}}) || !slices.Equal(got.Checkers, []code.Checker{{Name: "typescript", Files: 1}}) {
			t.Errorf("a check of lib and %s ends %+v with %+v, want it partial, without %s", path, got.Answer, got.Checkers, path)
		}
	}
	owner.Call("code.check", params{"folder": dir, "paths": []string{"nowhere"}}).AssertCode(api.CodeNotFound)
	owner.Call("code.check", params{"folder": dir, "paths": []string{"../out"}}).AssertCode(api.CodeBadRequest)
}

func TestACheckSaysWhatAProviderDoesNotCheck(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{
		"web/package.json": "{}\n",
		"web/main.ts":      "use gone\n",
		"go.mod":           "module example.com/fake\n",
		"lib/host.go":      "def host\n",
		"app/main.go":      "import ../lib/host.go\nuse host\nuse gone\n",
	})
	log := filepath.Join(t.TempDir(), "opened")
	// Neither names a diagnosticProvider. The row for gopls says it answers
	// for Go files all the same.
	fakeServer(t, dir, "typescript-language-server", "NYTE_TEST_LACKS=diagnosticProvider")
	fakeServer(t, dir, "gopls", "NYTE_TEST_LACKS=diagnosticProvider", "NYTE_TEST_LOADS=1", "NYTE_TEST_OPENED="+log)
	owner := nytetest.New(t).Owner()
	check := func(paths ...string) checked {
		t.Helper()
		return owner.Call("code.check", params{"folder": dir, "paths": paths}).Decode[checked]("")
	}

	lacking := check("web/main.ts")
	if want := (code.Answer{State: code.Unavailable, Provider: "typescript", Reason: "typescript has no diagnosticProvider"}); !same(lacking.Answer, want) || len(lacking.Diagnostics) != 0 {
		t.Errorf("a check with a server that answers no diagnostics ends %+v, want %+v", lacking.Answer, want)
	}

	folder := check()
	if want := []string{"app/main.go:3:5 error fake undefined: undefined: gone | use gone"}; !slices.Equal(folder.found(), want) || !slices.Equal(folder.Checkers, []code.Checker{{Name: "gopls", Files: 2}}) {
		t.Errorf("a check of the folder finds %q with %+v, want %q from gopls for its two Go files", folder.found(), folder.Checkers, want)
	}
	if want := []code.Unchecked{{What: "web/main.ts", Why: "typescript has no diagnosticProvider"}}; folder.Answer.State != code.Partial || !slices.Equal(folder.Answer.Unchecked, want) {
		t.Errorf("a check of the folder ends %+v, want it partial, without %+v and no word of go.mod", folder.Answer, want)
	}
	// A server that loads its root is shown a file it finds errors in before
	// they are believed, and no other.
	if shown, err := os.ReadFile(log); err != nil || string(shown) != filepath.Join(dir, "app", "main.go")+"\n" {
		t.Errorf("gopls was shown %q (%v), want only the file it found an error in", shown, err)
	}

	manifest := check("go.mod")
	if want := []code.Unchecked{{What: "go.mod", Why: "gopls doesn't check a file of this kind"}}; manifest.Answer.State != code.Partial || !slices.Equal(manifest.Answer.Unchecked, want) {
		t.Errorf("a check of go.mod ends %+v, want it partial, without %+v", manifest.Answer, want)
	}
	status := owner.Call("code.status", params{"folder": dir, "path": "lib/host.go"}).Decode[served]("")
	if len(status.Providers) != 1 || !offers(status.Providers[0], "check") {
		t.Errorf("the provider of lib/host.go is %+v, want gopls offering check", status.Providers)
	}
}

func TestTypeScriptAndGoplsCheckACallerOfWhatChanged(t *testing.T) {
	t.Parallel()
	tsc, err := filepath.Abs("../../../node_modules/.bin/tsc")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(tsc); err != nil {
		t.Skip("this checkout has no node_modules/.bin/tsc")
	}
	for _, needed := range []string{"node", "gopls"} {
		if _, err := exec.LookPath(needed); err != nil {
			t.Skipf("this machine has no %s", needed)
		}
	}
	dir := tree(t, map[string]string{
		"web/package.json":  "{\"name\": \"diag\", \"private\": true, \"type\": \"module\"}\n",
		"web/tsconfig.json": `{"compilerOptions": {"strict": true, "module": "esnext", "moduleResolution": "bundler", "noEmit": true}, "include": ["*.ts"]}` + "\n",
		"web/provider.ts":   "export function area(size: { w: number; h: number }): number {\n  return size.w * size.h;\n}\n",
		"web/consumer.ts":   "import { area } from \"./provider\";\n\nexport const a = area(2, 3);\n",
		"go/go.mod":         "module example.com/shapes\n\ngo 1.24\n",
		"go/shape/shape.go": "package shape\n\ntype Size struct{ W, H int }\n\nfunc Area(size Size) int { return size.W * size.H }\n",
		"go/cmd/main.go":    "package main\n\nimport \"example.com/shapes/shape\"\n\nfunc main() { println(shape.Area(2, 3)) }\n",
		"go/cmd/other.go":   "package main\n\nvar unrelated = 1\n",
	})
	fakeServer(t, dir, "tsc")
	if err := os.WriteFile(filepath.Join(dir, "node_modules", ".bin", "tsc"), []byte("#!/bin/sh\nexec '"+tsc+"' \"$@\"\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	owner := nytetest.New(t).Owner()
	check := func(with params) checked {
		t.Helper()
		with["folder"] = dir
		return owner.Call("code.check", with).Decode[checked]("")
	}
	if status := owner.Call("code.status", params{"folder": dir, "path": "web/provider.ts"}).Decode[served](""); len(status.Providers) != 1 || status.Providers[0].State != "ready" {
		t.Skipf("the TypeScript server here doesn't start: %+v", status.Providers)
	}

	for _, edited := range []string{"web/provider.ts", "go/shape/shape.go"} {
		if got := check(params{"paths": []string{edited}}); len(got.Diagnostics) != 0 || got.Answer.State != code.Complete || got.Counts.Errors != 0 {
			t.Errorf("a check of %s alone finds %q and ends %+v, want nothing, complete", edited, got.found(), got.Answer)
		}
	}
	folder := check(params{})
	want := []string{
		"go/cmd/main.go:5:37 error compiler WrongArgCount: too many arguments in call to shape.Area | func main() { println(shape.Area(2, 3)) }",
		"web/consumer.ts:3:26 error ts 2554: Expected 1 arguments, but got 2. | export const a = area(2, 3);",
	}
	if !slices.Equal(folder.found(), want) || folder.Counts.Errors != 2 {
		t.Errorf("a check of the folder finds\n%s\nwant\n%s", strings.Join(folder.found(), "\n"), strings.Join(want, "\n"))
	}
	if !slices.Equal(folder.Checkers, []code.Checker{{Name: "gopls", Files: 3}, {Name: "typescript", Files: 2}}) || !same(folder.Answer, code.Answer{State: code.Complete, Checked: "5 files"}) {
		t.Errorf("a check of the folder ran %+v and ends %+v, want gopls for 3 files and typescript for 2, complete", folder.Checkers, folder.Answer)
	}

	// An error in text an editor has not saved is found, and one in a file
	// written a moment ago.
	document := owner.Watch("documents.open", params{"folder": dir, "path": "go/cmd/other.go"})
	owner.Call("documents.change", params{
		"folder": dir, "path": "go/cmd/other.go", "version": document.Next().Decode[int]("version"),
		"changes": []params{{"text": "package main\n\nvar unrelated int = \"one\"\n"}},
	}).AssertOK()
	if err := os.WriteFile(filepath.Join(dir, "web", "consumer.ts"), []byte("import { area } from \"./provider\";\n\nexport const a = area({ w: 2, h: 3 });\nexport const b: string = a;\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	later := check(params{"paths": []string{"go/cmd", "web"}})
	want = []string{
		"go/cmd/main.go:5:37 error compiler WrongArgCount: too many arguments in call to shape.Area | func main() { println(shape.Area(2, 3)) }",
		"go/cmd/other.go:3:21 error compiler IncompatibleAssign: cannot use \"one\" (untyped string constant) as int value in variable declaration | var unrelated int = \"one\"",
		"web/consumer.ts:4:14 error ts 2322: Type 'number' is not assignable to type 'string'. | export const b: string = a;",
	}
	if !slices.Equal(later.found(), want) || later.Answer.State != code.Complete {
		t.Errorf("after an unsaved edit and a write, the check finds\n%s\n%+v\nwant, complete,\n%s", strings.Join(later.found(), "\n"), later.Answer, strings.Join(want, "\n"))
	}
}
