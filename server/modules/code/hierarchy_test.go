package code_test

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/lsptest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/modules/code"
)

type (
	implemented struct {
		Implementations []code.Symbol `json:"implementations"`
		Answer          code.Answer   `json:"answer"`
	}
	called struct {
		Callers []code.Call `json:"callers"`
		Answer  code.Answer `json:"answer"`
	}
	calling struct {
		Callees []code.Symbol `json:"callees"`
		Answer  code.Answer   `json:"answer"`
	}
	above struct {
		Supertypes []code.Symbol `json:"supertypes"`
		Answer     code.Answer   `json:"answer"`
	}
	below struct {
		Subtypes []code.Symbol `json:"subtypes"`
		Answer   code.Answer   `json:"answer"`
	}
)

// titles writes symbols as where each is, its kind and its name path.
func titles(symbols []code.Symbol) []string {
	lines := make([]string, len(symbols))
	for i, s := range symbols {
		lines[i] = fmt.Sprintf("%s:%d:%d %s %s", s.Path, s.Line, s.Column, s.Kind, strings.TrimPrefix(s.Container+"."+s.Name, "."))
	}
	return lines
}

// sites writes calls as where each is, its line, and the function it is in.
func sites(calls []code.Call) []string {
	lines := make([]string, len(calls))
	for i, c := range calls {
		lines[i] = fmt.Sprintf("%s:%d:%d %s, in %s %s", c.Path, c.Line, c.Column, c.Text, c.Kind, strings.TrimPrefix(c.Container+"."+c.Name, "."))
	}
	return lines
}

func differ(t *testing.T, what string, got, want []string, answer, wanted code.Answer) {
	t.Helper()
	if !slices.Equal(got, want) || !same(answer, wanted) {
		t.Errorf("%s are\n%s\n%+v\nwant\n%s\n%+v", what, strings.Join(got, "\n"), answer, strings.Join(want, "\n"), wanted)
	}
}

// calls is two packages: lib declares host, which a function, a method and
// nothing else there call, and relay, which calls only through a value. app
// calls host from a function and from outside any.
var calls = map[string]string{
	"package.json":     "{}\n",
	"lib/package.json": "{}\n",
	"lib/host.ts":      "def host\ndef boot\n  call host\n  call host\nclass Box\n  def open\n  call host\n\ndef relay\n  call fn!\n",
	"app/package.json": "{}\n",
	"app/main.ts":      "import ../lib/host.ts\ndef start\n  call host\n\ncall host\n",
	"app/notes.ts":     "the host is only written about here\n",
}

func TestCallersAreEveryCallWithTheFunctionItIsIn(t *testing.T) {
	t.Parallel()
	dir := tree(t, calls)
	lsptest.Install(t, dir, "typescript-language-server")
	owner := nytetest.New(t).Owner()

	want := []string{
		"app/main.ts:3:8 call host, in function start",
		"app/main.ts:5:6 call host, in module main.ts",
		"lib/host.ts:3:8 call host, in function boot",
		"lib/host.ts:4:8 call host, in function boot",
		"lib/host.ts:7:8 call host, in method Box.open",
	}
	first := owner.Call("code.callers", params{"folder": dir, "symbol": "lib/host.ts:host"})
	got := first.Decode[called]("")
	differ(t, "the callers of lib/host.ts:host", sites(got.Callers), want, got.Answer,
		code.Answer{State: code.Complete, Provider: "typescript", Checked: "3 files mention host; asked about 1 mention it did not list"})
	again := owner.Call("code.callers", params{"folder": dir, "symbol": "lib/host.ts:host"})
	if a, b := string(first.JSON().Raw("")), string(again.JSON().Raw("")); a != b {
		t.Errorf("the same call answered\n%s\nand then\n%s", a, b)
	}

	// A call is the same symbol, addressed by where it is written.
	at := owner.Call("code.callers", params{"folder": dir, "path": "app/main.ts", "line": 3, "column": 9}).Decode[called]("")
	if !slices.Equal(sites(at.Callers), want) {
		t.Errorf("the callers of the name at app/main.ts:3:9 are\n%s\nwant\n%s", strings.Join(sites(at.Callers), "\n"), strings.Join(want, "\n"))
	}

	class := owner.Call("code.callers", params{"folder": dir, "symbol": "Box"}).Decode[called]("")
	if unavailable := (code.Answer{State: code.Unavailable, Provider: "typescript", Reason: "typescript answers textDocument/prepareCallHierarchy with nothing at lib/host.ts:5:7"}); len(class.Callers) > 0 || !same(class.Answer, unavailable) {
		t.Errorf("the callers of a class answer %+v, want %+v", class, unavailable)
	}
}

func TestACallInAnotherViewIsFoundFromTheFunctionAroundIt(t *testing.T) {
	t.Parallel()
	dir := tree(t, calls)
	lsptest.Install(t, dir, "typescript-language-server", "NYTE_TEST_VIEWS=1")
	owner := nytetest.New(t).Owner()

	got := owner.Call("code.callers", params{"folder": dir, "symbol": "lib/host.ts:host"}).Decode[called]("")
	differ(t, "the callers of lib/host.ts:host", sites(got.Callers), []string{
		"app/main.ts:3:8 call host, in function start",
		"lib/host.ts:3:8 call host, in function boot",
		"lib/host.ts:4:8 call host, in function boot",
		"lib/host.ts:7:8 call host, in method Box.open",
	}, got.Answer, code.Answer{
		State: code.Partial, Provider: "typescript", Checked: "3 files mention host; asked about 4 mentions it did not list",
		Unchecked: []code.Unchecked{{What: "uses in app/main.ts", Why: "typescript answers for them from another view of the code, outside any function it lists calls for", Files: []string{"app/main.ts"}}},
	})
}

func TestCalleesAreNeverNoneForAFunctionThatCalls(t *testing.T) {
	t.Parallel()
	dir := tree(t, calls)
	lsptest.Install(t, dir, "typescript-language-server")
	blind := tree(t, calls)
	lsptest.Install(t, blind, "typescript-language-server", "NYTE_TEST_LACKS=signatureHelpProvider")
	owner := nytetest.New(t).Owner()

	host := []string{"lib/host.ts:1:5 function host"}
	for _, each := range []struct {
		folder, symbol string
		want           []string
		answer         code.Answer
	}{
		{dir, "lib/host.ts:boot", host, code.Answer{State: code.Complete, Provider: "typescript", Checked: "2 calls in boot that typescript names a function for"}},
		{dir, "Box.open", host, code.Answer{State: code.Complete, Provider: "typescript", Checked: "1 call in open that typescript names a function for"}},
		// The server lists no call for a function that calls through a value.
		{dir, "relay", nil, code.Answer{
			State: code.Partial, Provider: "typescript", Checked: "0 calls in relay that typescript names a function for",
			Unchecked: []code.Unchecked{{What: "a call at lib/host.ts:10:10", Why: "typescript names no function for it"}},
		}},
		{dir, "lib/host.ts:host", nil, code.Answer{State: code.Complete, Provider: "typescript", Checked: "no call is written in host"}},
		{blind, "lib/host.ts:host", nil, code.Answer{
			State: code.Partial, Provider: "typescript", Checked: "0 calls in host that typescript names a function for",
			Unchecked: []code.Unchecked{{What: "calls through a value in host", Why: "typescript lists no call, and has no signatureHelpProvider to find one with"}},
		}},
		{dir, "Box", nil, code.Answer{State: code.Unavailable, Provider: "typescript", Reason: "typescript answers textDocument/prepareCallHierarchy with nothing at lib/host.ts:5:7"}},
	} {
		got := owner.Call("code.callees", params{"folder": each.folder, "symbol": each.symbol}).Decode[calling]("")
		differ(t, "the callees of "+each.symbol, titles(got.Callees), each.want, got.Answer, each.answer)
	}
}

// kinds is a class two others are a kind of, one of them in another file,
// and a file that only writes about it.
func kinds(extension string) map[string]string {
	return map[string]string{
		"shape" + extension: "class Shape\n  def area\nclass Square\n  is Shape\n  def area\n",
		"round" + extension: "import shape" + extension + "\nclass Circle\n  is Shape\n  def area\n",
		"notes" + extension: "Shape is only written about here\n",
	}
}

func TestImplementationsAndTheTypesAboveAndBelow(t *testing.T) {
	t.Parallel()
	files := kinds(".py")
	files["pyproject.toml"] = ""
	dir := tree(t, files)
	lsptest.Install(t, dir, "basedpyright-langserver")
	owner := nytetest.New(t).Owner()

	under := []string{"round.py:2:7 class Circle", "shape.py:3:7 class Square"}
	answer := code.Answer{State: code.Complete, Provider: "pyright", Checked: "3 files mention Shape; asked about 1 mention it did not list"}
	first := owner.Call("code.implementations", params{"folder": dir, "symbol": "Shape"})
	got := first.Decode[implemented]("")
	differ(t, "the implementations of Shape", titles(got.Implementations), under, got.Answer, answer)
	if a, b := string(first.JSON().Raw("")), string(owner.Call("code.implementations", params{"folder": dir, "symbol": "Shape"}).JSON().Raw("")); a != b {
		t.Errorf("the same call answered\n%s\nand then\n%s", a, b)
	}
	method := owner.Call("code.implementations", params{"folder": dir, "symbol": "Shape.area"}).Decode[implemented]("")
	differ(t, "the implementations of Shape.area", titles(method.Implementations), []string{"round.py:4:7 method Circle.area", "shape.py:5:7 method Square.area"}, method.Answer,
		code.Answer{State: code.Complete, Provider: "pyright", Checked: "2 files mention area; asked about 1 mention it did not list"})

	sub := owner.Call("code.subtypes", params{"folder": dir, "symbol": "Shape"}).Decode[below]("")
	differ(t, "the subtypes of Shape", titles(sub.Subtypes), under, sub.Answer, answer)
	super := owner.Call("code.supertypes", params{"folder": dir, "symbol": "Circle"}).Decode[above]("")
	differ(t, "the supertypes of Circle", titles(super.Supertypes), []string{"shape.py:1:7 class Shape"}, super.Answer,
		code.Answer{State: code.Complete, Provider: "pyright", Checked: "1 file mentions Circle"})
	function := owner.Call("code.supertypes", params{"folder": dir, "symbol": "Circle.area"}).Decode[above]("")
	if unavailable := (code.Answer{State: code.Unavailable, Provider: "pyright", Reason: "pyright answers textDocument/prepareTypeHierarchy with nothing at round.py:4:7"}); len(function.Supertypes) > 0 || !same(function.Answer, unavailable) {
		t.Errorf("the supertypes of a method answer %+v, want %+v", function, unavailable)
	}
}

func TestAProviderSaysWhatItsImplementationsLeaveOutAndWhatItLacks(t *testing.T) {
	t.Parallel()
	files := kinds(".ts")
	files["package.json"] = "{}\n"
	dir := tree(t, files)
	lsptest.Install(t, dir, "typescript-language-server", "NYTE_TEST_LACKS=typeHierarchyProvider")
	owner := nytetest.New(t).Owner()

	// The row of the TypeScript servers says what their answer leaves out.
	got := owner.Call("code.implementations", params{"folder": dir, "symbol": "Shape"}).Decode[implemented]("")
	differ(t, "the implementations of Shape", titles(got.Implementations), []string{"round.ts:2:7 class Circle", "shape.ts:3:7 class Square"}, got.Answer, code.Answer{
		State: code.Partial, Provider: "typescript", Checked: "3 files mention Shape; asked about 1 mention it did not list",
		Unchecked: []code.Unchecked{{What: "what fits the type without naming it", Why: "typescript does not list it"}},
	})

	lacking := code.Answer{State: code.Unavailable, Provider: "typescript", Reason: "typescript has no typeHierarchyProvider"}
	if super := owner.Call("code.supertypes", params{"folder": dir, "symbol": "Circle"}).Decode[above](""); len(super.Supertypes) > 0 || !same(super.Answer, lacking) {
		t.Errorf("the supertypes of Circle answer %+v, want %+v", super, lacking)
	}
	if sub := owner.Call("code.subtypes", params{"folder": dir, "symbol": "Shape"}).Decode[below](""); len(sub.Subtypes) > 0 || !same(sub.Answer, lacking) {
		t.Errorf("the subtypes of Shape answer %+v, want %+v", sub, lacking)
	}
	status := owner.Call("code.status", params{"folder": dir, "path": "shape.ts"}).Decode[served]("")
	if len(status.Providers) != 1 || !offers(status.Providers[0], "implementations", "callers", "callees") || !slices.Equal(status.Providers[0].Lacks, []string{"supertypes", "subtypes", "actions", "extract", "inline", "move", "signature", "fix", "format", "imports", "implement", "generate", "deps", "upgrade", "tidy"}) {
		t.Errorf("the provider is %+v, want it to offer implementations, callers and callees, and to lack supertypes, subtypes and what changes code", status.Providers)
	}
}

// spread is a root whose server loads it when it starts: lib declares a
// class and a function, and app has a kind of the class and a call of the
// function in a file the server loads, in one it loads once asked about it,
// and in one it loads only when shown it.
var spread = map[string]string{
	"go.mod":             "module example.com/fake\n",
	"lib/shape.go":       "class Shape\ndef host\n",
	"app/box.go":         "import ../lib/shape.go\nclass Box\n  is Shape\ndef start\n  call host\n",
	"app/box_late.go":    "import ../lib/shape.go\nclass Late\n  is Shape\ndef later\n  call host\n",
	"app/box_foreign.go": "import ../lib/shape.go\nclass Foreign\n  is Shape\ndef far\n  call host\n",
}

func TestAServerThatLoadsItsRootIsAskedAboutEveryFileBeforeItsTypes(t *testing.T) {
	t.Parallel()
	dir := tree(t, spread)
	log := filepath.Join(t.TempDir(), "opened")
	// The server asks to hear of changes on disk, so what it has loaded
	// stays known between calls.
	lsptest.Install(t, dir, "gopls", "NYTE_TEST_LOADS=1", "NYTE_TEST_OPENED="+log, "NYTE_TEST_REGISTERS=workspace/didChangeWatchedFiles")
	owner := nytetest.New(t).Owner()

	// The server lists a kind in a file it loads only once asked about it,
	// whether or not it was asked before. The file it refuses is named.
	want := []string{"app/box.go:2:7 class Box", "app/box_late.go:2:7 class Late"}
	answer := code.Answer{
		State: code.Partial, Provider: "gopls", Checked: "gopls has loaded 3 of 4 files",
		Unchecked: []code.Unchecked{{What: "app/box_foreign.go", Why: "not loaded by gopls"}},
	}
	first := owner.Call("code.implementations", params{"folder": dir, "symbol": "Shape"})
	got := first.Decode[implemented]("")
	differ(t, "the implementations of Shape", titles(got.Implementations), want, got.Answer, answer)
	sub := owner.Call("code.subtypes", params{"folder": dir, "symbol": "Shape"}).Decode[below]("")
	differ(t, "the subtypes of Shape", titles(sub.Subtypes), want, sub.Answer, answer)
	super := owner.Call("code.supertypes", params{"folder": dir, "symbol": "Late"}).Decode[above]("")
	differ(t, "the supertypes of Late", titles(super.Supertypes), []string{"lib/shape.go:1:7 class Shape"}, super.Answer, answer)
	if shown, err := os.ReadFile(log); err == nil || !os.IsNotExist(err) {
		t.Errorf("for its types the server was shown\n%swant it shown nothing", shown)
	}

	// A call in the file it refuses is one it lists once shown the file, from
	// the function around the call.
	callers := owner.Call("code.callers", params{"folder": dir, "symbol": "host"}).Decode[called]("")
	differ(t, "the callers of host", sites(callers.Callers), []string{
		"app/box.go:5:8 call host, in function start",
		"app/box_foreign.go:5:8 call host, in function far",
		"app/box_late.go:5:8 call host, in function later",
	}, callers.Answer, code.Answer{State: code.Complete, Provider: "gopls", Checked: "4 files mention host; asked about 1 mention it did not list"})

	again := owner.Call("code.implementations", params{"folder": dir, "symbol": "Shape"})
	if a, b := string(first.JSON().Raw("")), string(again.JSON().Raw("")); a != b {
		t.Errorf("the same call answered\n%s\nand, after other calls,\n%s", a, b)
	}

	// A file that changed on disk is asked about again: the server no longer
	// loads this one.
	if err := os.WriteFile(filepath.Join(dir, "app", "box.go"), []byte("foreign\nimport ../lib/shape.go\nclass Box\n  is Shape\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	changed := owner.Call("code.implementations", params{"folder": dir, "symbol": "Shape"}).Decode[implemented]("")
	differ(t, "with a file the server stopped loading, the implementations of Shape", titles(changed.Implementations), want[1:], changed.Answer, code.Answer{
		State: code.Partial, Provider: "gopls", Checked: "gopls has loaded 2 of 4 files",
		Unchecked: []code.Unchecked{{What: "app/box.go and 1 more", Why: "not loaded by gopls", Files: []string{"app/box.go", "app/box_foreign.go"}}},
	})
}

func TestAFileAnEditorShowsIsNotTakenForOneTheServerLoadedAtTheStart(t *testing.T) {
	t.Parallel()
	dir := tree(t, spread)
	lsptest.Install(t, dir, "gopls", "NYTE_TEST_LOADS=1")
	owner := nytetest.New(t).Owner()

	owner.Watch("documents.open", params{"folder": dir, "path": "app/box.go"}).Next()
	got := owner.Call("code.implementations", params{"folder": dir, "symbol": "Shape"}).Decode[implemented]("")
	differ(t, "with a file open, the implementations of Shape", titles(got.Implementations), []string{"app/box.go:2:7 class Box", "app/box_late.go:2:7 class Late"}, got.Answer, code.Answer{
		State: code.Partial, Provider: "gopls", Checked: "gopls has loaded 2 of 4 files",
		Unchecked: []code.Unchecked{
			{What: "app/box.go", Why: "shown to gopls, which may then load code another way"},
			{What: "app/box_foreign.go", Why: "not loaded by gopls"},
		},
	})
}

// TestWhatRestsOnASymbolIsListedInTheFoldersOwnFilesAndCountedElsewhere has
// a folder in a repository, with a file git ignores in it, and a file beside
// the folder that declares what the folder uses.
func TestWhatRestsOnASymbolIsListedInTheFoldersOwnFilesAndCountedElsewhere(t *testing.T) {
	t.Parallel()
	dir := repository(t, map[string]string{
		"repo/package.json":     "{}\n",
		"repo/.gitignore":       "generated.ts\n",
		"repo/app/main.ts":      "import ../../deps/shape.ts\nclass Box\n  is Shape\n  def area\ndef start\n  call host\n  call local\ndef local\n",
		"repo/app/generated.ts": "import ../../deps/shape.ts\nclass Made\n  is Shape\ndef made\n  call host\n",
		"deps/shape.ts":         "class Shape\n  def area\ndef host\nclass Round\n  is Shape\ndef far\n  call host\n",
	})
	folder, deps := filepath.Join(dir, "repo"), filepath.Join(dir, "deps", "shape.ts")
	lsptest.Install(t, folder, "typescript-language-server")
	owner := nytetest.New(t).Owner()
	type counted struct {
		Outside int `json:"outside"`
	}
	asked := func(method string, with params) (*nytetest.Result, int) {
		t.Helper()
		with["folder"] = folder
		first := owner.Call(method, with)
		if a, b := string(first.JSON().Raw("")), string(owner.Call(method, with).JSON().Raw("")); a != b {
			t.Errorf("the same %s answered\n%s\nand then\n%s", method, a, b)
		}
		return first, first.Decode[counted]("").Outside
	}
	differs := func(what string, got, want []string, outside, wanted int) {
		t.Helper()
		if !slices.Equal(got, want) || outside != wanted {
			t.Errorf("%s are\n%s\nwith %d outside, want\n%s\nwith %d outside", what, strings.Join(got, "\n"), outside, strings.Join(want, "\n"), wanted)
		}
	}

	// What rests on a symbol is listed in the folder's own files. The rest is
	// counted: what a file outside the folder has, and what one git ignores
	// in it has. Asked for, it is listed after the folder's own.
	// An implementation is a place, and this server outlines no file outside
	// its root to name it by; a subtype has the name its server gave.
	for method, round := range map[string]string{"code.implementations": "symbol ", "code.subtypes": "class Round"} {
		kinds := []string{"app/main.ts:2:7 class Box", deps + ":4:7 " + round, "app/generated.ts:2:7 class Made"}
		answer, outside := asked(method, params{"symbol": "Shape"})
		rows := slices.Concat(answer.Decode[implemented]("").Implementations, answer.Decode[below]("").Subtypes)
		differs("by default, the rows of "+method+" for Shape", titles(rows), kinds[:1], outside, 2)
		answer, outside = asked(method, params{"symbol": "Shape", "outside": true})
		rows = slices.Concat(answer.Decode[implemented]("").Implementations, answer.Decode[below]("").Subtypes)
		differs("with outside, the rows of "+method+" for Shape", titles(rows), kinds, outside, 2)
	}
	calls := []string{
		"app/main.ts:6:8 call host, in function start",
		deps + ":7:8 call host, in function far",
		"app/generated.ts:5:8 call host, in function made",
	}
	answer, outside := asked("code.callers", params{"symbol": "host"})
	differs("by default, the callers of host", sites(answer.Decode[called]("").Callers), calls[:1], outside, 2)
	if state := answer.Decode[called]("").Answer.State; state != code.Complete {
		t.Errorf("the callers of host, with two counted and not listed, are %s, want complete", state)
	}
	answer, outside = asked("code.callers", params{"symbol": "host", "outside": true})
	differs("with outside, the callers of host", sites(answer.Decode[called]("").Callers), calls, outside, 2)

	// What a symbol rests on is listed wherever it is declared, the folder's
	// own first.
	answer, outside = asked("code.supertypes", params{"symbol": "Box"})
	differs("the supertypes of Box", titles(answer.Decode[above]("").Supertypes), []string{deps + ":1:7 class Shape"}, outside, 1)
	answer, outside = asked("code.callees", params{"symbol": "start"})
	differs("the callees of start", titles(answer.Decode[calling]("").Callees), []string{"app/main.ts:8:5 function local", deps + ":3:5 function host"}, outside, 1)
	// Where nothing is outside, the count is absent.
	if answer, _ = asked("code.callees", params{"symbol": "app/main.ts:Box.area"}); strings.Contains(string(answer.JSON().Raw("")), "outside") {
		t.Errorf("the callees of a method that calls nothing are %s, want no count of what is outside", answer.JSON().Raw(""))
	}
}

func TestTheCallersOfATwinAreListedWithTheSymbolsOwn(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{
		"go.mod":              "module example.com/fake\n",
		"lib/host.go":         "def host\n",
		"lib/host_foreign.go": "def host\n",
		"app/main.go":         "import ../lib/host.go\ndef start\n  call host\n",
		// In the other build, a call in a function and one in none.
		"app/only_foreign.go": "import ../lib/host.go\ndef far\n  call host\n\ncall host\n",
	})
	lsptest.Install(t, dir, "gopls", "NYTE_TEST_LOADS=1")
	owner := nytetest.New(t).Owner()

	for symbol, twin := range map[string]string{"lib/host.go:host": "lib/host_foreign.go:1", "lib/host_foreign.go:host": "lib/host.go:1"} {
		first := owner.Call("code.callers", params{"folder": dir, "symbol": symbol})
		got := first.Decode[called]("")
		want := []string{
			"app/main.go:3:8 call host, in function start",
			"app/only_foreign.go:3:8 call host, in function far",
			"app/only_foreign.go:5:6 call host, in module only_foreign.go",
		}
		if !slices.Equal(sites(got.Callers), want) || got.Answer.State != code.Complete || !strings.HasSuffix(got.Answer.Checked, "; declared again for another build at "+twin) {
			t.Errorf("the callers of %s are\n%s\n%+v\nwant, complete and with the twin at %s named,\n%s", symbol, strings.Join(sites(got.Callers), "\n"), got.Answer, twin, strings.Join(want, "\n"))
		}
		if a, b := string(first.JSON().Raw("")), string(owner.Call("code.callers", params{"folder": dir, "symbol": symbol}).JSON().Raw("")); a != b {
			t.Errorf("the same call answered\n%s\nand then\n%s", a, b)
		}
	}
}

// TestGoplsAnswersTheHierarchiesOfAWorkspace runs the gopls on this machine,
// when it has one.
func TestGoplsAnswersTheHierarchiesOfAWorkspace(t *testing.T) {
	t.Parallel()
	if _, err := exec.LookPath("gopls"); err != nil {
		t.Skip("this machine has no gopls")
	}
	dir := tree(t, map[string]string{
		"go.work":    "go 1.24\n\nuse (\n\t./lib\n\t./app\n)\n",
		"lib/go.mod": "module example.com/lib\n\ngo 1.24\n",
		"lib/lib.go": "package lib\n\ntype Reader interface {\n\tRead() string\n}\n\ntype File struct{}\n\nfunc (f *File) Read() string { return helper() }\n\ntype Text string\n\nfunc (t Text) Read() string { return string(t) }\n\nfunc helper() string { return \"x\" }\n\n" +
			"func Use(r Reader, fn func() string) string {\n\treturn r.Read() + helper() + Text(fn()).Read()\n}\n\nfunc Relay(fn func() string, b []byte) string {\n\treturn fn() + string(b)\n}\n\nfunc Sum(a, b int) int { return a + b }\n",
		// A type that reads by what it embeds, in a test.
		"lib/lib_test.go": "package lib\n\nimport \"testing\"\n\ntype fakeReader struct{ *File }\n\nfunc TestUse(t *testing.T) {\n\tif Use(fakeReader{}, helper) == \"\" {\n\t\tt.Fatal()\n\t}\n}\n",
		// The workspace loads neither a file for another system nor, until
		// it is asked about it, a module go.work leaves out.
		"lib/lib_plan9.go": "package lib\n\ntype Nine struct{}\n\nfunc (Nine) Read() string { return helper() }\n\nfunc onPlan9() string { return Use(Nine{}, helper) }\n",
		"app/go.mod":       "module example.com/app\n\ngo 1.24\n\nrequire example.com/lib v0.0.0\n",
		"app/main.go":      "package main\n\nimport \"example.com/lib\"\n\ntype quiet struct{}\n\nfunc (quiet) Read() string { return \"\" }\n\nfunc main() {\n\tlib.Use(quiet{}, nil)\n}\n",
		"ext/go.mod":       "module example.com/ext\n\ngo 1.24\n\nrequire example.com/lib v0.0.0\n\nreplace example.com/lib => ../lib\n",
		"ext/ext.go":       "package ext\n\nimport \"example.com/lib\"\n\ntype Outside struct{}\n\nfunc (Outside) Read() string { return \"\" }\n\nfunc Run() string { return lib.Use(Outside{}, nil) }\n",
	})
	owner := nytetest.New(t).Owner()

	status := owner.Call("code.status", params{"folder": dir, "path": "lib/lib.go"}).Decode[served]("")
	if len(status.Providers) != 1 || !offers(status.Providers[0], "implementations", "callers", "callees", "supertypes", "subtypes") {
		t.Errorf("the provider of lib/lib.go is %+v, want gopls offering each hierarchy", status.Providers)
	}

	// Every type that reads is listed, named or not, but the one in the file
	// gopls doesn't load, which the answer names.
	kinds := []string{
		"app/main.go:5:6 struct quiet",
		"ext/ext.go:5:6 struct Outside",
		"lib/lib.go:7:6 struct File",
		"lib/lib.go:11:6 class Text",
		"lib/lib_test.go:5:6 struct fakeReader",
	}
	answer := code.Answer{
		State: code.Partial, Provider: "gopls", Checked: "gopls has loaded 4 of 5 files",
		Unchecked: []code.Unchecked{{What: "lib/lib_plan9.go", Why: "not loaded by gopls"}},
	}
	first := owner.Call("code.implementations", params{"folder": dir, "symbol": "Reader"})
	got := first.Decode[implemented]("")
	differ(t, "the implementations of Reader", titles(got.Implementations), kinds, got.Answer, answer)
	method := owner.Call("code.implementations", params{"folder": dir, "symbol": "Reader.Read"}).Decode[implemented]("")
	differ(t, "the implementations of Reader.Read", titles(method.Implementations), []string{
		"app/main.go:7:14 method quiet.Read",
		"ext/ext.go:7:16 method Outside.Read",
		"lib/lib.go:9:16 method File.Read",
		"lib/lib.go:13:15 method Text.Read",
	}, method.Answer, answer)
	sub := owner.Call("code.subtypes", params{"folder": dir, "symbol": "Reader"}).Decode[below]("")
	differ(t, "the subtypes of Reader", titles(sub.Subtypes), kinds, sub.Answer, answer)
	super := owner.Call("code.supertypes", params{"folder": dir, "symbol": "File"}).Decode[above]("")
	differ(t, "the supertypes of File", titles(super.Supertypes), []string{"lib/lib.go:3:6 interface Reader"}, super.Answer, answer)
	function := owner.Call("code.subtypes", params{"folder": dir, "symbol": "Use"}).Decode[below]("")
	if unavailable := (code.Answer{State: code.Unavailable, Provider: "gopls", Reason: "gopls: not a type name"}); len(function.Subtypes) > 0 || !same(function.Answer, unavailable) {
		t.Errorf("the subtypes of a function answer %+v, want %+v", function, unavailable)
	}

	// The calls gopls lists from the workspace's view, and those in the file
	// for another system and in the module outside it, found from the
	// functions around them.
	callers := owner.Call("code.callers", params{"folder": dir, "symbol": "Use"}).Decode[called]("")
	differ(t, "the callers of Use", sites(callers.Callers), []string{
		"app/main.go:10:6 lib.Use(quiet{}, nil), in function main",
		"ext/ext.go:9:32 func Run() string { return lib.Use(Outside{}, nil) }, in function Run",
		"lib/lib_plan9.go:7:32 func onPlan9() string { return Use(Nine{}, helper) }, in function onPlan9",
		"lib/lib_test.go:8:5 if Use(fakeReader{}, helper) == \"\" {, in function TestUse",
	}, callers.Answer, code.Answer{State: code.Complete, Provider: "gopls", Checked: "5 files mention Use; asked about 2 mentions it did not list"})

	callees := owner.Call("code.callees", params{"folder": dir, "symbol": "Use"}).Decode[calling]("")
	differ(t, "the callees of Use", titles(callees.Callees), []string{
		"lib/lib.go:4:2 method Reader.Read",
		"lib/lib.go:13:15 method Text.Read",
		"lib/lib.go:15:6 function helper",
	}, callees.Answer, code.Answer{State: code.Complete, Provider: "gopls", Checked: "3 calls in Use that gopls names a function for"})
	// gopls lists no call for a function that calls only what it was passed.
	relay := owner.Call("code.callees", params{"folder": dir, "symbol": "Relay"}).Decode[calling]("")
	differ(t, "the callees of Relay", titles(relay.Callees), nil, relay.Answer, code.Answer{
		State: code.Partial, Provider: "gopls", Checked: "0 calls in Relay that gopls names a function for",
		Unchecked: []code.Unchecked{{What: "a call at lib/lib.go:22:11", Why: "gopls names no function for it"}},
	})
	sum := owner.Call("code.callees", params{"folder": dir, "symbol": "Sum"}).Decode[calling]("")
	differ(t, "the callees of Sum", titles(sum.Callees), nil, sum.Answer, code.Answer{State: code.Complete, Provider: "gopls", Checked: "no call is written in Sum"})

	again := owner.Call("code.implementations", params{"folder": dir, "symbol": "Reader"})
	if a, b := string(first.JSON().Raw("")), string(again.JSON().Raw("")); a != b {
		t.Errorf("the same call answered\n%s\nand, after other calls,\n%s", a, b)
	}

	// A type written to disk is read from there by the next call, though
	// gopls is asked again only about the files that changed.
	if err := os.WriteFile(filepath.Join(dir, "app", "more.go"), []byte("package main\n\ntype loud struct{}\n\nfunc (loud) Read() string { return \"!\" }\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	written := owner.Call("code.implementations", params{"folder": dir, "symbol": "Reader"}).Decode[implemented]("")
	answer.Checked = "gopls has loaded 5 of 6 files"
	differ(t, "with a type in a file just written, the implementations of Reader", titles(written.Implementations), slices.Insert(slices.Clone(kinds), 1, "app/more.go:3:6 struct loud"), written.Answer, answer)

	// gopls is asked again about a file that changed: built for another
	// system now, it is one gopls no longer loads.
	if err := os.WriteFile(filepath.Join(dir, "app", "more.go"), []byte("//go:build plan9\n\npackage main\n\ntype loud struct{}\n\nfunc (loud) Read() string { return \"!\" }\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	changed := owner.Call("code.implementations", params{"folder": dir, "symbol": "Reader"}).Decode[implemented]("")
	differ(t, "with that file built for another system, the implementations of Reader", titles(changed.Implementations), kinds, changed.Answer, code.Answer{
		State: code.Partial, Provider: "gopls", Checked: "gopls has loaded 4 of 6 files",
		Unchecked: []code.Unchecked{{What: "app/more.go and 1 more", Why: "not loaded by gopls", Files: []string{"app/more.go", "lib/lib_plan9.go"}}},
	})
}

// TestGoplsListsTheFoldersOwnRowsAndTheCallersOfATwin runs the gopls on this
// machine, when it has one.
func TestGoplsListsTheFoldersOwnRowsAndTheCallersOfATwin(t *testing.T) {
	t.Parallel()
	if _, err := exec.LookPath("gopls"); err != nil {
		t.Skip("this machine has no gopls")
	}
	dir := repository(t, map[string]string{
		"go.mod":                "module example.com/tw\n\ngo 1.24\n",
		"power/online.go":       "//go:build !plan9\n\npackage power\n\nfunc Online() bool { return true }\n",
		"power/online_plan9.go": "package power\n\nfunc Online() bool { return false }\n",
		"power/sleep_plan9.go":  "package power\n\nfunc Asleep() bool { return !Online() }\n",
		"cmd/app/main.go":       "package main\n\nimport (\n\t\"fmt\"\n\n\t\"example.com/tw/power\"\n)\n\nfunc main() { fmt.Println(power.Online()) }\n",
		"cmd/app/shut.go":       "package main\n\nimport \"io\"\n\ntype door struct{}\n\nfunc (door) Close() error { return nil }\n\nvar _ io.Closer = door{}\n",
	})
	owner := nytetest.New(t).Owner()

	// The standard library has many types that close, and the folder one.
	type counted struct {
		Outside int `json:"outside"`
	}
	first := owner.Call("code.implementations", params{"folder": dir, "symbol": "io.Closer"})
	own, outside := first.Decode[implemented](""), first.Decode[counted]("").Outside
	if want := []string{"cmd/app/shut.go:5:6 struct door"}; !slices.Equal(titles(own.Implementations), want) || outside < 10 || own.Answer.State != code.Partial {
		t.Errorf("what implements io.Closer is %q with %d outside, %+v, want %q, the standard library's counted, and the file for plan9 not checked", titles(own.Implementations), outside, own.Answer, want)
	}
	all := owner.Call("code.implementations", params{"folder": dir, "symbol": "io.Closer", "outside": true})
	if rows := all.Decode[implemented]("").Implementations; len(rows) != 1+outside || all.Decode[counted]("").Outside != outside || rows[0].Path != "cmd/app/shut.go" || !filepath.IsAbs(rows[1].Path) {
		t.Errorf("with outside, what implements io.Closer is %d rows from %q with %d outside, want the folder's own and then the %d", len(rows), titles(rows[:min(2, len(rows))]), all.Decode[counted]("").Outside, outside)
	}
	if a, b := string(first.JSON().Raw("")), string(owner.Call("code.implementations", params{"folder": dir, "symbol": "io.Closer"}).JSON().Raw("")); a != b {
		t.Errorf("the same call answered\n%s\nand, after another,\n%s", a, b)
	}
	// What a type is a kind of is listed where it is declared.
	super := owner.Call("code.supertypes", params{"folder": dir, "symbol": "door"})
	if rows := super.Decode[above]("").Supertypes; len(rows) == 0 || super.Decode[counted]("").Outside != len(rows) || !slices.ContainsFunc(rows, func(s code.Symbol) bool {
		return s.Name == "Closer" && strings.HasSuffix(s.Path, filepath.Join("io", "io.go"))
	}) {
		t.Errorf("the supertypes of door are %q with %d outside, want io.Closer among them and all of them outside", titles(rows), super.Decode[counted]("").Outside)
	}

	// Online is declared for plan9 again, and Asleep calls it there.
	for _, symbol := range []string{"power/online.go:Online", "power/online_plan9.go:Online"} {
		callers := owner.Call("code.callers", params{"folder": dir, "symbol": symbol}).Decode[called]("")
		want := []string{
			"cmd/app/main.go:9:33 func main() { fmt.Println(power.Online()) }, in function main",
			"power/sleep_plan9.go:3:30 func Asleep() bool { return !Online() }, in function Asleep",
		}
		if !slices.Equal(sites(callers.Callers), want) || callers.Answer.State != code.Complete || !strings.Contains(callers.Answer.Checked, "; declared again for another build at power/online") {
			t.Errorf("the callers of %s are\n%s\n%+v\nwant, complete and with the twin named,\n%s", symbol, strings.Join(sites(callers.Callers), "\n"), callers.Answer, strings.Join(want, "\n"))
		}
	}
}

// TestTypeScriptAnswersTheHierarchiesItHas runs the TypeScript server this
// repository installs, when it is installed.
func TestTypeScriptAnswersTheHierarchiesItHas(t *testing.T) {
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
		"lib/src/shape.ts": "export interface Shape {\n  area(): number;\n}\n\nexport class Rect implements Shape {\n  area(): number {\n    return measure(2);\n  }\n}\n\nexport function measure(n: number): number {\n  return n * 2;\n}\n\n" +
			"export function show(s: Shape): string {\n  return String(s.area()) + measure(1);\n}\n\nexport function relay(task: () => number): number {\n  return task();\n}\n\nexport function sum(a: number, b: number): number {\n  return a + b;\n}\n",
		"lib/src/index.ts":  "export { measure, show, Rect } from \"./shape.ts\";\nexport type { Shape } from \"./shape.ts\";\n",
		"app/package.json":  "{\"name\": \"app\"}\n",
		"app/tsconfig.json": config,
		"app/src/main.ts": "import { measure, show, Rect } from \"../../lib/src/index.ts\";\nimport type { Shape } from \"../../lib/src/index.ts\";\n\nclass Circle implements Shape {\n  area(): number {\n    return measure(3);\n  }\n}\n\nclass Square extends Rect {}\n\n" +
			"const literal: Shape = { area: () => 1 };\n\nfunction make(): Shape {\n  return { area: () => 4 };\n}\n\nexport const made = show(new Circle()) + show(make()) + show(literal) + show(new Square()) + measure(5);\n",
		// It fits the shape and never names it.
		"app/src/loose.ts": "export class Loose {\n  area(): number {\n    return 7;\n  }\n}\n",
		// No project includes this file.
		"app/scripts/tool.ts": "import { measure } from \"../../lib/src/shape.ts\";\n\nfunction work() {\n  return measure(7);\n}\n\nmeasure(8);\n",
	})
	lsptest.Install(t, dir, "tsc")
	if err := os.WriteFile(filepath.Join(dir, "node_modules", ".bin", "tsc"), []byte("#!/bin/sh\nexec '"+tsc+"' \"$@\"\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	owner := nytetest.New(t).Owner()

	status := owner.Call("code.status", params{"folder": dir, "path": "lib/src/shape.ts"}).Decode[served]("")
	if len(status.Providers) != 1 || status.Providers[0].State != "ready" {
		t.Skipf("the TypeScript server here doesn't start: %+v", status.Providers)
	}
	if !offers(status.Providers[0], "implementations", "callers", "callees", "actions", "fix", "format", "imports", "implement") || !slices.Equal(status.Providers[0].Lacks, []string{"supertypes", "subtypes", "extract", "inline", "move", "signature", "generate", "deps", "upgrade", "tidy"}) {
		t.Errorf("the provider of lib/src/shape.ts is %+v, want it to offer implementations, callers, callees, actions and what the engine knows its actions for, and to lack supertypes, subtypes and the rest", status.Providers[0])
	}

	// Every call in each package, and in the file no project includes, with
	// no document open.
	first := owner.Call("code.callers", params{"folder": dir, "symbol": "lib/src/shape.ts:measure"})
	callers := first.Decode[called]("")
	differ(t, "the callers of measure", sites(callers.Callers), []string{
		"app/scripts/tool.ts:4:10 return measure(7);, in function work",
		"app/scripts/tool.ts:7:1 measure(8);, in module tool.ts",
		"app/src/main.ts:6:12 return measure(3);, in method Circle.area",
		"app/src/main.ts:18:94 export const made = show(new Circle()) + show(make()) + show(literal) + show(new Square()) + measure(5);, in module main.ts",
		"lib/src/shape.ts:7:12 return measure(2);, in method Rect.area",
		"lib/src/shape.ts:16:29 return String(s.area()) + measure(1);, in function show",
	}, callers.Answer, code.Answer{State: code.Complete, Provider: "typescript", Checked: "4 files mention measure"})
	if a, b := string(first.JSON().Raw("")), string(owner.Call("code.callers", params{"folder": dir, "symbol": "lib/src/shape.ts:measure"}).JSON().Raw("")); a != b {
		t.Errorf("the same call answered\n%s\nand then\n%s", a, b)
	}

	// The server names a function for a call to a method or a function, and
	// none for String, which is a value, nor for a callback.
	callees := owner.Call("code.callees", params{"folder": dir, "symbol": "show"}).Decode[calling]("")
	differ(t, "the callees of show", titles(callees.Callees), []string{
		"lib/src/shape.ts:2:3 method Shape.area",
		"lib/src/shape.ts:11:17 function measure",
	}, callees.Answer, code.Answer{State: code.Complete, Provider: "typescript", Checked: "2 calls in show that typescript names a function for"})
	relay := owner.Call("code.callees", params{"folder": dir, "symbol": "relay"}).Decode[calling]("")
	differ(t, "the callees of relay", titles(relay.Callees), nil, relay.Answer, code.Answer{
		State: code.Partial, Provider: "typescript", Checked: "0 calls in relay that typescript names a function for",
		Unchecked: []code.Unchecked{{What: "a call at lib/src/shape.ts:20:14", Why: "typescript names no function for it"}},
	})
	sum := owner.Call("code.callees", params{"folder": dir, "symbol": "sum"}).Decode[calling]("")
	differ(t, "the callees of sum", titles(sum.Callees), nil, sum.Answer, code.Answer{State: code.Complete, Provider: "typescript", Checked: "no call is written in sum"})

	// What names the interface is listed: classes, an object and a function's
	// result declared to be one. The class that only fits it is not, and the
	// answer says so.
	implementations := owner.Call("code.implementations", params{"folder": dir, "symbol": "lib/src/shape.ts:Shape"}).Decode[implemented]("")
	differ(t, "the implementations of Shape", titles(implementations.Implementations), []string{
		"app/src/main.ts:4:7 class Circle",
		"app/src/main.ts:10:7 class Square",
		"app/src/main.ts:12:24 symbol literal.",
		"app/src/main.ts:15:10 symbol make.",
		"lib/src/shape.ts:5:14 class Rect",
	}, implementations.Answer, code.Answer{
		State: code.Partial, Provider: "typescript", Checked: "3 files mention Shape",
		Unchecked: []code.Unchecked{{What: "what fits the type without naming it", Why: "typescript does not list it"}},
	})

	lacking := code.Answer{State: code.Unavailable, Provider: "typescript", Reason: "typescript has no typeHierarchyProvider"}
	if super := owner.Call("code.supertypes", params{"folder": dir, "symbol": "Rect"}).Decode[above](""); len(super.Supertypes) > 0 || !same(super.Answer, lacking) {
		t.Errorf("the supertypes of a class answer %+v, want %+v", super, lacking)
	}
	if sub := owner.Call("code.subtypes", params{"folder": dir, "symbol": "Rect"}).Decode[below](""); len(sub.Subtypes) > 0 || !same(sub.Answer, lacking) {
		t.Errorf("the subtypes of a class answer %+v, want %+v", sub, lacking)
	}
}

func TestUsesCallersAndRenameBatchShownFiles(t *testing.T) {
	t.Parallel()
	files := map[string]string{
		"package.json":      "{}\n",
		"lib/def.ts":        "def target\n",
		"a000/use.ts":       "import ../lib/def.ts\ndef first\n  call target\n",
		"m050/use.ts":       "import ../lib/def.ts\ndef middle\n  call target\n",
		"z104/use.ts":       "import ../lib/def.ts\ndef last\n  call target\n",
		"a000/package.json": "{}\n",
		"m050/package.json": "{}\n",
		"z104/package.json": "{}\n",
	}
	for i := range 101 {
		files[fmt.Sprintf("n%03d.ts", i)] = "target is only written about here\n"
	}
	dir := tree(t, files)
	asked := filepath.Join(t.TempDir(), "asked")
	lsptest.Install(t, dir, "tsc", "NYTE_TEST_ASKED="+asked)
	owner := nytetest.New(t).Owner()

	traceOpen := func(t *testing.T) (peak, atRename int) {
		t.Helper()
		log, err := os.ReadFile(asked)
		if err != nil {
			t.Fatal(err)
		}
		open := map[string]bool{}
		for line := range strings.Lines(string(log)) {
			method, file, ok := strings.Cut(strings.TrimSpace(line), " ")
			if !ok {
				continue
			}
			switch method {
			case "textDocument/didOpen":
				open[file] = true
				peak = max(peak, len(open))
			case "textDocument/didClose":
				delete(open, file)
			case "textDocument/rename":
				atRename = len(open)
			}
		}
		return peak, atRename
	}
	resetLog := func() {
		if err := os.WriteFile(asked, nil, 0o600); err != nil {
			t.Fatal(err)
		}
	}

	refs := owner.Call("code.references", params{"folder": dir, "symbol": "lib/def.ts:target"}).Decode[referenced]("")
	if refs.Answer.State != code.Complete || len(refs.References) != 4 {
		t.Fatalf("references answered %+v with %d rows, want complete with 4", refs.Answer, len(refs.References))
	}
	if peak, _ := traceOpen(t); peak == 0 || peak > 101 {
		t.Fatalf("references peak open files = %d, want 1..101", peak)
	}

	resetLog()
	gotCalls := owner.Call("code.callers", params{"folder": dir, "symbol": "lib/def.ts:target"}).Decode[called]("")
	if gotCalls.Answer.State != code.Complete || len(gotCalls.Callers) != 3 {
		t.Fatalf("callers answered %+v with %d rows, want complete with 3", gotCalls.Answer, len(gotCalls.Callers))
	}
	if peak, _ := traceOpen(t); peak == 0 || peak > 101 {
		t.Fatalf("callers peak open files = %d, want 1..101", peak)
	}

	resetLog()
	renamed := owner.Call("code.rename", params{"folder": dir, "symbol": "lib/def.ts:target", "new_name": "renamed", "plan": true}).Decode[acted]("")
	if renamed.Answer.State != code.Complete || len(renamed.Changes) != 4 {
		t.Fatalf("rename --plan answered %+v with %d files, want complete with 4", renamed.Answer, len(renamed.Changes))
	}
	if peak, atRename := traceOpen(t); peak == 0 || peak > 101 || atRename != 4 {
		t.Fatalf("rename --plan peak open=%d, open at textDocument/rename=%d; want peak<=101 and atRename=4", peak, atRename)
	}
}
