package code_test

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/lsptest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/modules/code"
	"github.com/interfaces-lab/nyte/server/modules/language"
)

type checked struct {
	Diagnostics []code.Diagnostic `json:"diagnostics"`
	Counts      code.Counts       `json:"counts"`
	Checkers    []code.Checker    `json:"checkers"`
	Published   []string          `json:"published"`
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
	lsptest.Install(t, dir, "typescript-language-server")
	owner := nytetest.Trusting(t)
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
		// One file is named in what, and so listed nowhere else.
		if got.Answer.State != code.Partial || !slices.EqualFunc(got.Answer.Unchecked, []code.Unchecked{{What: path, Why: why}}, code.Unchecked.Same) || !slices.Equal(got.Checkers, []code.Checker{{Name: "typescript", Files: 1}}) {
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
	lsptest.Install(t, dir, "typescript-language-server", "NYTE_TEST_LACKS=diagnosticProvider")
	lsptest.Install(t, dir, "gopls", "NYTE_TEST_LACKS=diagnosticProvider", "NYTE_TEST_LOADS=1", "NYTE_TEST_OPENED="+log)
	owner := nytetest.Trusting(t)
	check := func(paths ...string) checked {
		t.Helper()
		return owner.Call("code.check", params{"folder": dir, "paths": paths}).Decode[checked]("")
	}

	lacking := check("web/main.ts")
	if want := (code.Answer{State: code.Unavailable, Provider: "typescript", Reason: "typescript has no diagnosticProvider"}); !same(lacking.Answer, want) || len(lacking.Diagnostics) != 0 || !slices.Equal(lacking.Published, []string{"web/main.ts"}) {
		t.Errorf("a check with a server that answers no diagnostics ends %+v, published %q, want %+v and web/main.ts published", lacking.Answer, lacking.Published, want)
	}

	folder := check()
	if want := []string{"app/main.go:3:5 error fake undefined: undefined: gone | use gone"}; !slices.Equal(folder.found(), want) || !slices.Equal(folder.Checkers, []code.Checker{{Name: "gopls", Files: 2}}) {
		t.Errorf("a check of the folder finds %q with %+v, want %q from gopls for its two Go files", folder.found(), folder.Checkers, want)
	}
	if want := []code.Unchecked{{What: "web/main.ts", Why: "typescript has no diagnosticProvider"}}; folder.Answer.State != code.Partial || !slices.Equal(folder.Published, []string{"web/main.ts"}) || !slices.EqualFunc(folder.Answer.Unchecked, want, code.Unchecked.Same) {
		t.Errorf("a check of the folder ends %+v, want it partial, without %+v and no word of go.mod", folder.Answer, want)
	}
	// A file gopls has in a package it loaded is asked about as it is.
	if shown, err := os.ReadFile(log); !os.IsNotExist(err) {
		t.Errorf("gopls was shown %q (%v), want it shown nothing", shown, err)
	}

	manifest := check("go.mod")
	if want := []code.Unchecked{{What: "go.mod", Why: "gopls doesn't check a file of this kind"}}; manifest.Answer.State != code.Partial || !slices.Equal(manifest.Published, []string{"go.mod"}) || !slices.EqualFunc(manifest.Answer.Unchecked, want, code.Unchecked.Same) {
		t.Errorf("a check of go.mod ends %+v, want it partial, without %+v", manifest.Answer, want)
	}
	status := owner.Call("code.status", params{"folder": dir, "path": "lib/host.go"}).Decode[served]("")
	if len(status.Providers) != 1 || !offers(status.Providers[0], "check") {
		t.Errorf("the provider of lib/host.go is %+v, want gopls offering check", status.Providers)
	}
}

// typescriptReady skips a test of the real TypeScript server where it isn't
// installed. One that is installed and doesn't start fails the test: what
// starts it may be what broke.
func typescriptReady(t *testing.T, status served) {
	t.Helper()
	switch {
	case len(status.Providers) == 1 && status.Providers[0].State == language.StateReady:
	case len(status.Providers) == 1 && status.Providers[0].State == language.StateMissing:
		t.Skipf("this machine has no TypeScript server: %+v", status.Providers)
	default:
		t.Fatalf("the TypeScript server doesn't start: %+v", status.Providers)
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
		// Nothing gopls builds here has these: alone, one has errors it
		// doesn't have beside the other, and one has none.
		"go/tagged/main.go": "//go:build special\n\npackage main\n\nfunc main() { helper() }\n",
		"go/tagged/help.go": "//go:build special\n\npackage main\n\nfunc helper() {}\n",
	})
	lsptest.Install(t, dir, "tsc")
	if err := os.WriteFile(filepath.Join(dir, "node_modules", ".bin", "tsc"), []byte("#!/bin/sh\nexec '"+tsc+"' \"$@\"\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	owner := nytetest.Trusting(t)
	check := func(with params) checked {
		t.Helper()
		with["folder"] = dir
		return owner.Call("code.check", with).Decode[checked]("")
	}
	typescriptReady(t, owner.Call("code.status", params{"folder": dir, "path": "web/provider.ts"}).Decode[served](""))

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
	answer := code.Answer{State: code.Partial, Checked: "5 files", Unchecked: []code.Unchecked{{What: "2 files in go/tagged", Why: "in no package gopls builds here", Files: []string{"go/tagged/help.go", "go/tagged/main.go"}}}}
	if !slices.Equal(folder.Checkers, []code.Checker{{Name: "gopls", Files: 3}, {Name: "typescript", Files: 2}}) || !same(folder.Answer, answer) {
		t.Errorf("a check of the folder ran %+v and ends %+v, want gopls for 3 files and typescript for 2, and %+v", folder.Checkers, folder.Answer, answer)
	}
	if built := check(params{"paths": []string{"go/cmd", "go/shape", "web"}}); !same(built.Answer, code.Answer{State: code.Complete, Checked: "5 files"}) {
		t.Errorf("a check of what is built here ends %+v, want it complete", built.Answer)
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

func TestACheckLeavesOutAFileItsProviderBuildsForNothing(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{
		"go.mod":                "module example.com/fake\n",
		"lib/host.go":           "def host\n",
		"app/main.go":           "import ../lib/host.go\nuse host\nuse gone\n",
		"other/one_module.go":   "def one\n",
		"other/two_module.go":   "import one_module.go\nuse one\nuse lost\n",
		"sys/port_foreign.go":   "use missing\n",
		"tools/clean_tagged.go": "def tool\n",
		"tools/gen_tagged.go":   "use nothing\n",
	})
	log := filepath.Join(t.TempDir(), "opened")
	lsptest.Install(t, dir, "gopls", "NYTE_TEST_LOADS=1", "NYTE_TEST_OPENED="+log)
	owner := nytetest.Trusting(t)

	first := owner.Call("code.check", params{"folder": dir})
	got := first.Decode[checked]("")
	want := []string{
		"app/main.go:3:5 error fake undefined: undefined: gone | use gone",
		"other/two_module.go:3:5 error fake undefined: undefined: lost | use lost",
		"sys/port_foreign.go:1:5 error fake undefined: undefined: missing | use missing",
	}
	if !slices.Equal(got.found(), want) || got.Counts != (code.Counts{Errors: 3}) {
		t.Errorf("the check finds\n%s\n%+v\nwant, and no more counted,\n%s", strings.Join(got.found(), "\n"), got.Counts, strings.Join(want, "\n"))
	}
	// This server answers for go.mod too, as one that names a
	// diagnosticProvider does for every file it serves.
	answer := code.Answer{State: code.Partial, Provider: "gopls", Checked: "6 files", Unchecked: []code.Unchecked{{What: "2 files in tools", Why: "in no package gopls builds here", Files: []string{"tools/clean_tagged.go", "tools/gen_tagged.go"}}}}
	if !same(got.Answer, answer) || !slices.Equal(got.Checkers, []code.Checker{{Name: "gopls", Files: 6}}) {
		t.Errorf("the check ends %+v with %+v, want %+v for 6 files", got.Answer, got.Checkers, answer)
	}
	// It is shown the file it refuses, and the first file of each folder it
	// has files of in no package, which is when it loads a package for the
	// folder if it can.
	shown, err := os.ReadFile(log)
	opened := strings.Join([]string{"sys/port_foreign.go", "other/one_module.go", "tools/clean_tagged.go", ""}, "\n")
	if err != nil || strings.ReplaceAll(string(shown), dir+"/", "") != opened {
		t.Errorf("gopls was shown\n%s(%v)\nwant\n%s", shown, err, opened)
	}
	again := owner.Call("code.check", params{"folder": dir})
	if a, b := string(first.JSON().Raw("")), string(again.JSON().Raw("")); a != b {
		t.Errorf("the same call answered\n%s\nand then\n%s", a, b)
	}

	alone := owner.Call("code.check", params{"folder": dir, "paths": []string{"tools/gen_tagged.go"}}).Decode[checked]("")
	if want := (code.Answer{State: code.Partial, Checked: "0 files", Unchecked: []code.Unchecked{{What: "1 file in tools", Why: "in no package gopls builds here", Files: []string{"tools/gen_tagged.go"}}}}); !same(alone.Answer, want) || len(alone.Diagnostics) != 0 || alone.Counts != (code.Counts{}) {
		t.Errorf("a check of the one file ends %+v with %+v, want %+v and nothing found", alone.Answer, alone.Counts, want)
	}
}

func TestACheckReadsWhatAProviderPublishesForAFileItOpens(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{
		"built/compile_flags.txt": "",
		"built/bad.c":             "use gone\nwarn slow\n",
		"built/good.c":            "def fine\n",
		"built/quiet_silent.c":    "def unheard\n",
		"loose/broken.h":          "use nothing\n",
		"loose/whole.h":           "def whole\n",
		"vendor/a/one.h":          "use nothing\n",
		"vendor/b/two.h":          "use nothing\n",
		"vendor/c/three.h":        "use nothing\n",
		"vendor/c/d/four.h":       "use nothing\n",
	})
	lsptest.Install(t, dir, "clangd", "NYTE_TEST_LACKS=diagnosticProvider", "NYTE_TEST_PUBLISHES=1")
	app := nytetest.New(t)
	owner := app.Trusting()

	first := owner.Call("code.check", params{"folder": dir, "paths": []string{"built/bad.c", "built/good.c", "loose"}})
	got := first.Decode[checked]("")
	if want := []string{"built/bad.c:1:5 error fake undefined: undefined: gone | use gone"}; !slices.Equal(got.found(), want) || got.Counts != (code.Counts{Errors: 1, Warnings: 1}) {
		t.Errorf("the check finds %q and counts %+v, want %q, and a warning", got.found(), got.Counts, want)
	}
	// With no compile_flags.txt above it, clangd builds a file by guess: it
	// is believed when it finds nothing wrong, and not when it finds errors.
	answer := code.Answer{State: code.Partial, Provider: "clangd", Checked: "3 files", Unchecked: []code.Unchecked{{What: "1 file in loose", Why: "clangd finds errors building by guess, with no compile_commands.json or compile_flags.txt", Files: []string{"loose/broken.h"}}}}
	if !same(got.Answer, answer) || !slices.Equal(got.Checkers, []code.Checker{{Name: "clangd", Files: 3}}) {
		t.Errorf("the check ends %+v with %+v, want %+v for 3 files", got.Answer, got.Checkers, answer)
	}
	again := owner.Call("code.check", params{"folder": dir, "paths": []string{"built/bad.c", "built/good.c", "loose"}})
	if a, b := string(first.JSON().Raw("")), string(again.JSON().Raw("")); a != b {
		t.Errorf("the same call answered\n%s\nand then\n%s", a, b)
	}
	if clean := owner.Call("code.check", params{"folder": dir, "paths": []string{"built/good.c", "loose/whole.h"}}).Decode[checked](""); !same(clean.Answer, code.Answer{State: code.Complete, Provider: "clangd", Checked: "2 files"}) {
		t.Errorf("a check of what is clean ends %+v, want it complete for 2 files", clean.Answer)
	}
	// More than three folders left out for one reason are named by the one
	// they are under.
	vendored := owner.Call("code.check", params{"folder": dir, "paths": []string{"vendor"}}).Decode[checked]("")
	if want := []code.Unchecked{{What: "4 files under vendor", Why: "clangd finds errors building by guess, with no compile_commands.json or compile_flags.txt", Files: []string{"vendor/a/one.h", "vendor/b/two.h", "vendor/c/d/four.h", "vendor/c/three.h"}}}; !slices.EqualFunc(vendored.Answer.Unchecked, want, code.Unchecked.Same) || len(vendored.Diagnostics) != 0 || vendored.Counts != (code.Counts{}) {
		t.Errorf("a check of files in four folders that clangd builds by guess ends %+v with %+v, want %+v and nothing found", vendored.Answer, vendored.Counts, want)
	}
	if status := owner.Call("code.status", params{"folder": dir, "path": "built/good.c"}).Decode[served](""); len(status.Providers) != 1 || !offers(status.Providers[0], "check") {
		t.Errorf("the provider of built/good.c is %+v, want clangd offering check", status.Providers)
	}

	// Text an editor has not saved is what the file is opened with, and the
	// document stays as it is.
	document := owner.Watch("documents.open", params{"folder": dir, "path": "built/good.c"})
	owner.Call("documents.change", params{
		"folder": dir, "path": "built/good.c", "version": document.Next().Decode[int]("version"),
		"changes": []params{{"text": "use unsaved\n"}},
	}).AssertOK()
	for range 2 {
		if unsaved := owner.Call("code.check", params{"folder": dir, "paths": []string{"built/good.c"}}).Decode[checked](""); !slices.Equal(unsaved.found(), []string{"built/good.c:1:5 error fake undefined: undefined: unsaved | use unsaved"}) {
			t.Errorf("a check of unsaved text finds %q, want the use of what nothing declares", unsaved.found())
		}
	}

	// A file the provider publishes nothing for is not checked, once the
	// wait for it is over. The waits of the calls before are over first.
	app.Clock().Pass(time.Minute)
	silent := make(chan checked)
	go func() {
		silent <- owner.Dial().Call("code.check", params{"folder": dir, "paths": []string{"built/quiet_silent.c"}}).Decode[checked]("")
	}()
	app.Clock().Pass(time.Minute)
	if got, want := <-silent, (code.Answer{State: code.Partial, Checked: "0 files", Unchecked: []code.Unchecked{{What: "1 file in built", Why: "nothing from clangd in 30 s", Files: []string{"built/quiet_silent.c"}}}}); !same(got.Answer, want) || len(got.Checkers) != 0 {
		t.Errorf("a check of a file clangd publishes nothing for ends %+v with %+v, want %+v", got.Answer, got.Checkers, want)
	}
}

func TestClangdChecksAFileOnceItPublishesForIt(t *testing.T) {
	t.Parallel()
	if _, err := exec.LookPath("clangd"); err != nil {
		t.Skip("this machine has no clangd")
	}
	dir := tree(t, map[string]string{
		"built/compile_flags.txt": "",
		"built/sum.h":             "int sum(int a, int b);\n",
		"built/sum.c":             "#include \"sum.h\"\n\nint sum(int a, int b) { return a + b; }\n",
		"built/use.c":             "#include \"sum.h\"\n\nint twice(int a) { return sum(a, a, a); }\n",
		// With no compile_flags.txt above them, these are built by guess.
		"loose/part.h":  "counted total(counted a);\n",
		"loose/whole.c": "int whole(void) { return 1; }\n",
	})
	owner := nytetest.Trusting(t)
	if status := owner.Call("code.status", params{"folder": dir, "path": "built/sum.c"}).Decode[served](""); len(status.Providers) != 1 || status.Providers[0].State != "ready" || !offers(status.Providers[0], "check") {
		t.Skipf("the clangd here doesn't start, or isn't one that checks: %+v", status.Providers)
	}

	first := owner.Call("code.check", params{"folder": dir})
	got := first.Decode[checked]("")
	// What clangd calls a finding is its own to word.
	if want := "built/use.c:3:37 error clang typecheck_call_too_many_args: "; len(got.Diagnostics) != 1 || !strings.HasPrefix(got.found()[0], want) {
		t.Errorf("the check finds\n%s\nwant one finding,\n%s", strings.Join(got.found(), "\n"), want)
	}
	answer := code.Answer{State: code.Partial, Provider: "clangd", Checked: "4 files", Unchecked: []code.Unchecked{{What: "1 file in loose", Why: "clangd finds errors building by guess, with no compile_commands.json or compile_flags.txt", Files: []string{"loose/part.h"}}}}
	if !same(got.Answer, answer) || !slices.Equal(got.Checkers, []code.Checker{{Name: "clangd", Files: 4}}) {
		t.Errorf("the check ends %+v with %+v, want %+v", got.Answer, got.Checkers, answer)
	}
	again := owner.Call("code.check", params{"folder": dir})
	if a, b := string(first.JSON().Raw("")), string(again.JSON().Raw("")); a != b {
		t.Errorf("the same call answered\n%s\nand then\n%s", a, b)
	}

	// A change to a header on disk is in the next check of what includes it,
	// whether or not an editor has that open.
	document := owner.Watch("documents.open", params{"folder": dir, "path": "built/sum.c"})
	document.Next()
	if err := os.WriteFile(filepath.Join(dir, "built", "sum.h"), []byte("int sum(int a, int b, int c);\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	later := owner.Call("code.check", params{"folder": dir, "paths": []string{"built"}}).Decode[checked]("")
	if want := "built/sum.c:3:5 error clang conflicting_types: "; len(later.Diagnostics) != 1 || !strings.HasPrefix(later.found()[0], want) || later.Answer.State != code.Complete {
		t.Errorf("after the header changed, the check finds\n%s\n%+v\nwant one finding, complete,\n%s", strings.Join(later.found(), "\n"), later.Answer, want)
	}
}

func TestAnAnswerListsEveryFileThatWhatItLeftUncheckedOnlyCounts(t *testing.T) {
	t.Parallel()
	files := map[string]string{"package.json": "{}\n", "main.ts": "def main\n"}
	// More files than a call names, in several folders, that no server here
	// can check.
	var want []string
	for i := range 230 {
		path := fmt.Sprintf("tools/t%d/part%03d.py", i%3, i)
		files[path] = "def part\n"
		want = append(want, path)
	}
	slices.Sort(want)
	dir := tree(t, files)
	lsptest.Install(t, dir, "typescript-language-server")
	lsptest.Install(t, dir, "basedpyright-langserver", "NYTE_TEST_LACKS=diagnosticProvider")
	owner := nytetest.Trusting(t)

	first := owner.Call("code.check", params{"folder": dir})
	left := first.Decode[checked]("").Answer.Unchecked
	if len(left) != 1 || left[0].What != "tools/t0/part000.py and 229 more" || !slices.Equal(left[0].Files, want) {
		t.Errorf("the check left %d entries, the first %+v; want one that names the first file in what and lists all %d", len(left), left, len(want))
	}
	if again := owner.Call("code.check", params{"folder": dir}); string(first.JSON().Raw("")) != string(again.JSON().Raw("")) {
		t.Error("the same check listed what it left otherwise the second time")
	}
}

func TestProviderFailureInOnePackageDoesNotSkipSiblingPackage(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{
		"a/package.json":        "{}\n",
		"a/a.ts":                "const a = 1\n",
		"b/package.json":        "{}\n",
		"b/b.ts":                "use gone\n",
		"py/pyproject.toml":     "",
		"py/a.py":               "def ok\n",
		"py/sub/pyproject.toml": "",
		"py/sub/b.py":           "use gone\n",
	})
	lsptest.Install(t, filepath.Join(dir, "a"), "typescript-language-server", "NYTE_TEST_LACKS=diagnosticProvider")
	lsptest.Install(t, filepath.Join(dir, "b"), "typescript-language-server")
	lsptest.Install(t, filepath.Join(dir, "py"), "basedpyright-langserver", "NYTE_TEST_LACKS=diagnosticProvider")
	lsptest.Install(t, filepath.Join(dir, "py", "sub"), "basedpyright-langserver")
	owner := nytetest.Trusting(t)

	ts := owner.Call("code.check", params{"folder": dir, "paths": []string{"a", "b"}}).Decode[checked]("")
	if !slices.Equal(ts.found(), []string{"b/b.ts:1:5 error fake undefined: undefined: gone | use gone"}) || !slices.Equal(ts.Checkers, []code.Checker{{Name: "typescript", Files: 1}}) || ts.Answer.State != code.Partial {
		t.Fatalf("checking sibling ts packages answered %+v, want b/b.ts checked with error and a/a.ts unchecked", ts)
	}
	py := owner.Call("code.check", params{"folder": dir, "paths": []string{"py"}}).Decode[checked]("")
	if !slices.Equal(py.found(), []string{"py/sub/b.py:1:5 error fake undefined: undefined: gone | use gone"}) || !slices.Equal(py.Checkers, []code.Checker{{Name: "pyright", Files: 1}}) || py.Answer.State != code.Partial {
		t.Fatalf("checking nested py packages answered %+v, want py/sub/b.py checked with error and py/a.py unchecked", py)
	}
}

func TestACheckReadsAFileAsTheLanguageAssignedToIt(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{"package.json": "{}\n", "notes.txt": "use missing\n"})
	lsptest.Install(t, dir, "typescript-language-server")
	owner := nytetest.Trusting(t)
	owner.Call("language.assign", params{"folder": dir, "path": "notes.txt", "language": "typescript"}).AssertOK()
	found := owner.Call("code.check", params{"folder": dir, "paths": []string{"notes.txt"}}).Decode[checked]("").found()
	if want := []string{"notes.txt:1:5 error fake undefined: undefined: missing | use missing"}; !slices.Equal(found, want) {
		t.Errorf("a check of notes.txt found %q, want what TypeScript finds in it", found)
	}
}
