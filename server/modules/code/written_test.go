package code_test

import (
	"fmt"
	"maps"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/lsptest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/modules/code"
)

// rowsOf writes each reference on a line as rows does, with a twin marked.
func rowsOf(references []code.Reference) []string {
	lines := rows(references)
	for i, r := range references {
		if r.Twin {
			lines[i] = strings.Replace(lines[i], "(declaration)", "(declaration, twin)", 1)
		}
	}
	return lines
}

func TestASymbolDeclaredAgainForAnotherBuildIsListedAndRenamedWithIt(t *testing.T) {
	t.Parallel()
	tree := map[string]string{
		"go.mod":              "module example.com/fake\n",
		"lib/host.go":         "def host\n",
		"lib/host_foreign.go": "def host\n",
		"app/main.go":         "import ../lib/host.go\nuse host\n",
		"app/only_foreign.go": "import ../lib/host.go\nuse host\n",
		// The same name in a file of the other build, with no use in common.
		"sys/sys_foreign.go": "def host\nuse host\n",
	}
	dir := repository(t, tree)
	lsptest.Install(t, dir, "gopls", "NYTE_TEST_LOADS=1")
	owner := nytetest.New(t).Owner()

	for symbol, want := range map[string][]string{
		"lib/host.go:host": {
			"app/main.go:2:5 use host",
			"app/only_foreign.go:2:5 use host",
			"lib/host.go:1:5 def host (declaration)",
			"lib/host_foreign.go:1:5 def host (declaration, twin)",
		},
		"lib/host_foreign.go:host": {
			"app/main.go:2:5 use host",
			"app/only_foreign.go:2:5 use host",
			"lib/host.go:1:5 def host (declaration, twin)",
			"lib/host_foreign.go:1:5 def host (declaration)",
		},
		"sys/sys_foreign.go:host": {
			"sys/sys_foreign.go:1:5 def host (declaration)",
			"sys/sys_foreign.go:2:5 use host",
		},
	} {
		first := owner.Call("code.references", params{"folder": dir, "symbol": symbol})
		got := first.Decode[referenced]("")
		if !slices.Equal(rowsOf(got.References), want) {
			t.Errorf("the references to %s are\n%s\nwant\n%s", symbol, strings.Join(rowsOf(got.References), "\n"), strings.Join(want, "\n"))
		}
		twin := map[string]string{"lib/host.go:host": "lib/host_foreign.go:1", "lib/host_foreign.go:host": "lib/host.go:1"}[symbol]
		if said := strings.HasSuffix(got.Answer.Checked, "; declared again for another build at "+twin); got.Answer.State != code.Complete || said != (twin != "") || twin == "" && strings.Contains(got.Answer.Checked, "another build") {
			t.Errorf("the references to %s end %+v, want them complete, and the twin at %q named", symbol, got.Answer, twin)
		}
		again := owner.Call("code.references", params{"folder": dir, "symbol": symbol})
		if a, b := string(first.JSON().Raw("")), string(again.JSON().Raw("")); a != b {
			t.Errorf("the same call answered\n%s\nand then\n%s", a, b)
		}
	}

	plan := owner.Call("code.rename", params{"folder": dir, "symbol": "lib/host.go:host", "new_name": "guest", "plan": true}).Decode[renamed]("")
	done := owner.Call("code.rename", params{"folder": dir, "symbol": "lib/host.go:host", "new_name": "guest", "expect": plan.ID}).Decode[renamed]("")
	want := []code.Change{{Path: "app/main.go", Edits: 1}, {Path: "app/only_foreign.go", Edits: 1}, {Path: "lib/host.go", Edits: 1}, {Path: "lib/host_foreign.go", Edits: 1}}
	if !slices.Equal(done.Changes, want) || !done.Applied || done.Answer.State != code.Complete || !strings.HasSuffix(done.Answer.Checked, "; declared again for another build at lib/host_foreign.go:1, and renamed there") {
		t.Errorf("the rename answers %+v, want %+v, applied, complete, and the twin renamed", done, want)
	}
	after := files(t, dir)
	for path, text := range map[string]string{
		"lib/host.go": "def guest\n", "lib/host_foreign.go": "def guest\n", "app/main.go": "import ../lib/host.go\nuse guest\n",
		"app/only_foreign.go": "import ../lib/host.go\nuse guest\n", "sys/sys_foreign.go": tree["sys/sys_foreign.go"],
	} {
		if after[path] != text {
			t.Errorf("after the rename %s is %q, want %q", path, after[path], text)
		}
	}
	sameFiles(t, "the plan's diff, applied by git", planned(t, tree, plan), after)
}

func TestANamePathIsReadWhereItIsWrittenWhenNoOutlineHasIt(t *testing.T) {
	t.Parallel()
	dir := repository(t, map[string]string{
		"repo/package.json":                  "{}\n",
		"repo/.gitignore":                    "node_modules\n",
		"repo/app/main.ts":                   "import ../../deps/fmt.ts\nuse fmt.Errorf\n",
		"repo/app/more.ts":                   "import ../../deps/fmt.ts\nuse fmt.Errorf\nuse fmt.Errorf\n",
		"repo/lib/host.ts":                   "class lib\n  def host\n",
		"repo/lib/uses.ts":                   "import host.ts\nuse lib.host\n",
		"repo/lib/one.ts":                    "import ../../deps/log.ts\nuse log.Print\n",
		"repo/lib/two.ts":                    "import ../../deps/log2.ts\nuse log.Print\n",
		"repo/lib/dep.ts":                    "import ../node_modules/dep/index.ts\nuse dep.glue\n",
		"repo/node_modules/dep/index.ts":     "class dep\n  def glue\n",
		"repo/node_modules/dep/package.json": "{}\n",
		"deps/fmt.ts":                        "class fmt\n  def Errorf\n  def Sprintf\n",
		"deps/log.ts":                        "class log\n  def Print\n",
		"deps/log2.ts":                       "class log\n  def Print\n",
	})
	folder := filepath.Join(dir, "repo")
	outside := filepath.Join(dir, "deps", "fmt.ts")
	lsptest.Install(t, folder, "typescript-language-server", "NYTE_TEST_KNOWS="+outside)
	owner := nytetest.New(t).Owner()

	// Declared outside the folder, and written inside it.
	first := owner.Call("code.references", params{"folder": folder, "symbol": "fmt.Errorf"})
	got := first.Decode[referenced]("")
	want := []string{
		outside + ":2:7 def Errorf (declaration)",
		"app/main.ts:2:9 use fmt.Errorf",
		"app/more.ts:2:9 use fmt.Errorf",
		"app/more.ts:3:9 use fmt.Errorf",
	}
	if !slices.Equal(rows(got.References), want) {
		t.Errorf("the references to fmt.Errorf are\n%s\nwant\n%s", strings.Join(rows(got.References), "\n"), strings.Join(want, "\n"))
	}
	if answer := (code.Answer{State: code.Complete, Provider: "typescript", Checked: "2 files mention Errorf; 3 uses here of what is declared outside the folder's own files, which are not searched"}); !same(got.Answer, answer) {
		t.Errorf("the references to fmt.Errorf end %+v, want %+v", got.Answer, answer)
	}
	again := owner.Call("code.references", params{"folder": folder, "symbol": "fmt.Errorf"})
	if a, b := string(first.JSON().Raw("")), string(again.JSON().Raw("")); a != b {
		t.Errorf("the same call answered\n%s\nand then\n%s", a, b)
	}
	// By a place it is written, it is the same symbol.
	if at := owner.Call("code.references", params{"folder": folder, "path": "app/more.ts", "line": 3, "column": 10}).Decode[referenced](""); !slices.Equal(rows(at.References), want) || !same(at.Answer, got.Answer) {
		t.Errorf("the references to the name at app/more.ts:3:10 are %q, %+v, want what fmt.Errorf has", rows(at.References), at.Answer)
	}

	// What isn't the folder's own is not renamed: a file outside it, and
	// one git ignores in it.
	for symbol, in := range map[string]string{"fmt.Errorf": outside, "dep.glue": "node_modules/dep/index.ts"} {
		refused := owner.Call("code.rename", params{"folder": folder, "symbol": symbol, "new_name": "other"}).Decode[renamed]("")
		if want := (code.Answer{State: code.Unavailable, Provider: "typescript", Reason: symbol + " is declared outside the folder's own files, in " + in}); !same(refused.Answer, want) || refused.Applied || len(refused.Changes) != 0 {
			t.Errorf("renaming %s answers %+v, want %+v and nothing changed", symbol, refused, want)
		}
	}
	if glue := owner.Call("code.definition", params{"folder": folder, "symbol": "dep.glue"}).Decode[defined](""); len(glue.Definitions) != 1 || glue.Definitions[0].Path != "node_modules/dep/index.ts" {
		t.Errorf("dep.glue is defined at %+v, want it in node_modules", glue.Definitions)
	}

	// A name path that says more than the outline does names what the
	// outline has, as if it were addressed with its file.
	qualified := owner.Call("code.references", params{"folder": folder, "symbol": "lib.host"})
	filed := owner.Call("code.references", params{"folder": folder, "symbol": "lib/host.ts:lib.host"})
	if a, b := string(qualified.JSON().Raw("")), string(filed.JSON().Raw("")); a != b || len(qualified.Decode[referenced]("").References) != 2 {
		t.Errorf("lib.host answered\n%s\nand with its file\n%s\nwant the same two rows", a, b)
	}

	// Written for two things, it is neither.
	several := owner.Call("code.definition", params{"folder": folder, "symbol": "log.Print"}).AssertCode(api.CodeBadRequest).Err()
	if want := "log.Print is written for 2 symbols; address one by the path, line and column of a place it is written:\n" +
		filepath.Join(dir, "deps", "log.ts") + ":2:7, written at lib/one.ts:2:9\n" + filepath.Join(dir, "deps", "log2.ts") + ":2:7, written at lib/two.ts:2:9"; several == nil || several.Message != want {
		t.Errorf("a name path written for two symbols is refused with %+v, want\n%s", several, want)
	}

	// Written nowhere, it is what a provider knows by that name.
	known := owner.Call("code.definition", params{"folder": folder, "symbol": "fmt.Sprintf"}).Decode[defined]("")
	if len(known.Definitions) != 1 || known.Definitions[0] != (code.Location{Path: outside, Line: 3, Column: 7, Text: "def Sprintf"}) || known.Answer.State != code.Complete {
		t.Errorf("fmt.Sprintf is defined at %+v, %+v, want %s:3:7", known.Definitions, known.Answer, outside)
	}
	owner.Call("code.definition", params{"folder": folder, "symbol": "fmt.Nothing"}).AssertCode(api.CodeNotFound)
	owner.Call("code.definition", params{"folder": folder, "symbol": "nowhere.Nothing"}).AssertCode(api.CodeNotFound)
}

func TestGoplsAnswersForTwinsOpenFilesAndWhatADependencyDeclares(t *testing.T) {
	t.Parallel()
	for _, needed := range []string{"gopls", "go"} {
		if _, err := exec.LookPath(needed); err != nil {
			t.Skipf("this machine has no %s", needed)
		}
	}
	tree := map[string]string{
		"go.mod":                "module example.com/tw\n\ngo 1.24\n",
		"power/online.go":       "//go:build !plan9\n\npackage power\n\nfunc Online() bool { return true }\n",
		"power/online_plan9.go": "package power\n\nfunc Online() bool { return false }\n",
		"power/sleep_plan9.go":  "package power\n\nfunc Asleep() bool { return !Online() }\n",
		"cmd/app/main.go":       "package main\n\nimport (\n\t\"fmt\"\n\n\t\"example.com/tw/power\"\n)\n\nfunc main() { fmt.Println(power.Online()) }\n",
		"cmd/app/shut.go":       "package main\n\nimport \"io\"\n\ntype door struct{}\n\nfunc (door) Close() error { return nil }\n\nvar _ io.Reader\n",
		// The same name in a file of another build, with no use in common.
		"sys/online_plan9.go": "package sys\n\nfunc Online() bool { return true }\n\nfunc use() bool { return Online() }\n",
		"sys/sys.go":          "package sys\n\nconst Version = 1\n",
	}
	dir := repository(t, tree)
	tree[".gitignore"] = "node_modules\n"
	owner := nytetest.New(t).Owner()
	references := func(with params) *nytetest.Result {
		t.Helper()
		with["folder"] = dir
		return owner.Call("code.references", with)
	}

	first := references(params{"symbol": "power/online.go:Online"})
	got := first.Decode[referenced]("")
	want := []string{
		"cmd/app/main.go:9:33 func main() { fmt.Println(power.Online()) }",
		"power/online.go:5:6 func Online() bool { return true } (declaration)",
		"power/online_plan9.go:3:6 func Online() bool { return false } (declaration, twin)",
		"power/sleep_plan9.go:3:30 func Asleep() bool { return !Online() }",
	}
	if !slices.Equal(rowsOf(got.References), want) || got.Answer.State != code.Complete || !strings.HasSuffix(got.Answer.Checked, "; declared again for another build at power/online_plan9.go:3") {
		t.Errorf("the references to Online are\n%s\n%+v\nwant, complete and with the twin named,\n%s", strings.Join(rowsOf(got.References), "\n"), got.Answer, strings.Join(want, "\n"))
	}
	if other := references(params{"symbol": "sys/online_plan9.go:Online"}).Decode[referenced](""); len(other.References) != 2 || strings.Contains(other.Answer.Checked, "another build") {
		t.Errorf("the Online of another package has %q, %+v, want its own two rows and no twin", rowsOf(other.References), other.Answer)
	}

	// A file an editor has open in the view gopls started with leaves the
	// answer as it was, to the byte. One of another build has gopls take a
	// second view: the rows are the same, and each mention is asked about.
	owner.Watch("documents.open", params{"folder": dir, "path": "cmd/app/main.go"}).Next()
	if a, b := string(first.JSON().Raw("")), string(references(params{"symbol": "power/online.go:Online"}).JSON().Raw("")); a != b {
		t.Errorf("with an ordinary file open the call answered\n%s\nwant what it answered with none,\n%s", b, a)
	}
	owner.Watch("documents.open", params{"folder": dir, "path": "sys/online_plan9.go"}).Next()
	apart := references(params{"symbol": "power/online.go:Online"}).Decode[referenced]("")
	if !slices.Equal(rowsOf(apart.References), want) || apart.Answer.State != code.Complete || strings.Contains(apart.Answer.Checked, "had loaded") {
		t.Errorf("with a file of another build open the references are\n%s\n%+v\nwant the same rows, with each mention asked about", strings.Join(rowsOf(apart.References), "\n"), apart.Answer)
	}

	// What the standard library declares is addressed as it is written, or,
	// written nowhere, as gopls knows it by name. Its uses here are counted,
	// and it is not renamed.
	printed := references(params{"symbol": "fmt.Println"}).Decode[referenced]("")
	declared := slices.IndexFunc(printed.References, func(r code.Reference) bool { return r.Declaration })
	if len(printed.References) != 2 || declared < 0 || !strings.HasSuffix(printed.References[declared].Path, filepath.Join("fmt", "print.go")) || printed.References[1-declared].Path != "cmd/app/main.go" ||
		!same(printed.Answer, code.Answer{State: code.Complete, Provider: "gopls", Checked: "1 file mentions Println; 1 use here of what is declared outside the folder's own files, which are not searched"}) {
		t.Errorf("the references to fmt.Println are %q, %+v, want its declaration in the standard library and the one use", rowsOf(printed.References), printed.Answer)
	}
	closer := owner.Call("code.definition", params{"folder": dir, "symbol": "io.Closer"}).Decode[defined]("")
	if len(closer.Definitions) != 1 || !strings.HasSuffix(closer.Definitions[0].Path, filepath.Join("io", "io.go")) || !strings.HasPrefix(closer.Definitions[0].Text, "type Closer interface") {
		t.Errorf("io.Closer is defined at %+v, want it in the standard library's io.go", closer.Definitions)
	}
	implemented := owner.Call("code.implementations", params{"folder": dir, "symbol": "io.Closer"}).Decode[struct {
		Implementations []code.Symbol `json:"implementations"`
	}]("")
	if !slices.ContainsFunc(implemented.Implementations, func(s code.Symbol) bool { return s.Path == "cmd/app/shut.go" && s.Name == "door" }) {
		t.Errorf("what implements io.Closer has no door of cmd/app/shut.go among its %d rows", len(implemented.Implementations))
	}
	for _, symbol := range []string{"io.Closer", "fmt.Println"} {
		refused := owner.Call("code.rename", params{"folder": dir, "symbol": symbol, "new_name": "X"}).Decode[renamed]("")
		if refused.Answer.State != code.Unavailable || !strings.HasPrefix(refused.Answer.Reason, symbol+" is declared outside the folder's own files, in ") || refused.Applied {
			t.Errorf("renaming %s answers %+v, want it unavailable for what the folder doesn't own", symbol, refused)
		}
	}

	// A rename takes the twin with it, and each build still builds.
	plan := owner.Call("code.rename", params{"folder": dir, "symbol": "power/online.go:Online", "new_name": "Connected", "plan": true}).Decode[renamed]("")
	sameFiles(t, "after a plan", files(t, dir), tree)
	done := owner.Call("code.rename", params{"folder": dir, "symbol": "power/online.go:Online", "new_name": "Connected", "expect": plan.ID}).Decode[renamed]("")
	changed := []code.Change{{Path: "cmd/app/main.go", Edits: 1}, {Path: "power/online.go", Edits: 1}, {Path: "power/online_plan9.go", Edits: 1}, {Path: "power/sleep_plan9.go", Edits: 1}}
	if !slices.Equal(done.Changes, changed) || !done.Applied || done.Answer.State != code.Complete || !strings.HasSuffix(done.Answer.Checked, ", and renamed there") {
		t.Errorf("the rename answers %+v, want %+v, applied and complete, with the twin renamed", done, changed)
	}
	// The open documents hold their own text: what is on disk is the rest.
	for _, build := range [][]string{{"GOOS=plan9", "GOARCH=amd64"}, nil} {
		for _, path := range []string{"./power/...", "./sys/..."} {
			vet := exec.CommandContext(t.Context(), "go", "vet", path)
			vet.Dir, vet.Env = dir, append(os.Environ(), append(build, "GOFLAGS=-mod=mod", "GOWORK=off")...)
			if out, err := vet.CombinedOutput(); err != nil {
				t.Errorf("after the rename, go vet %s with %v fails: %v\n%s", path, build, err, out)
			}
		}
	}
	if after := files(t, dir); after["power/online_plan9.go"] != "package power\n\nfunc Connected() bool { return false }\n" || after["power/sleep_plan9.go"] != "package power\n\nfunc Asleep() bool { return !Connected() }\n" || after["sys/online_plan9.go"] != tree["sys/online_plan9.go"] {
		t.Errorf("after the rename the files of the other build are %q, want the twin and its caller renamed and the other Online left", after)
	}
}

func TestAMemberATypeHasFromAnotherIsFoundWhereItIsWrittenOnAValueOfTheType(t *testing.T) {
	t.Parallel()
	needsGopls(t)
	var many strings.Builder
	many.WriteString("package goods\n\n")
	for i := range 9 {
		fmt.Fprintf(&many, "func shut%d(a%d gate) { a%d.Shut() }\n", i, i, i)
	}
	dir := repository(t, map[string]string{
		"go.mod":       "module example.com/goods\n\ngo 1.24\n",
		"door.go":      "package goods\n\ntype leaf struct{}\n\nfunc (leaf) Shut() {}\n\ntype Door struct{ leaf }\n",
		"gate.go":      "package goods\n\ntype gate struct{}\n\nfunc (gate) Shut() {}\n\nfunc (gate) Fatalf(string) {}\n",
		"many.go":      many.String(),
		"room.go":      "package goods\n\nfunc leave(g gate, front *Door) {\n\tg.Shut()\n\tfront.Shut()\n}\n",
		"room_test.go": "package goods\n\nimport \"testing\"\n\nfunc TestLeave(t *testing.T) {\n\tgate{}.Fatalf(\"\")\n\tg := gate{}\n\tg.Fatalf(\"no\")\n\tt.Fatalf(\"yes\")\n}\n",
	})
	owner := nytetest.New(t).Owner()
	call := func(symbol string) *nytetest.Result {
		t.Helper()
		return owner.Call("code.references", params{"folder": dir, "symbol": symbol})
	}

	// testing.T has Fatalf from a type it embeds, which nothing here writes.
	// The method of another type with the name is not taken for it.
	first := call("testing.T.Fatalf")
	got := first.Decode[referenced]("")
	own := slices.DeleteFunc(rows(got.References), filepath.IsAbs)
	if !slices.Equal(own, []string{"room_test.go:9:4 t.Fatalf(\"yes\")"}) || got.Answer.State != code.Complete || !slices.ContainsFunc(got.References, func(r code.Reference) bool {
		return r.Declaration && strings.HasSuffix(r.Path, filepath.Join("testing", "testing.go"))
	}) {
		t.Errorf("the references to testing.T.Fatalf are %q, %+v, want its declaration in the standard library and the one use here, complete", rows(got.References), got.Answer)
	}
	if again := call("testing.T.Fatalf"); string(first.JSON().Raw("")) != string(again.JSON().Raw("")) {
		t.Errorf("the same call answered\n%s\nand then\n%s", first.JSON().Raw(""), again.JSON().Raw(""))
	}
	// A type of the folder's own is no different.
	if shut := call("Door.Shut").Decode[referenced](""); !slices.Equal(rows(shut.References), []string{"door.go:5:13 func (leaf) Shut() {} (declaration)", "room.go:5:8 front.Shut()"}) {
		t.Errorf("the references to Door.Shut are %q, want the method it has from leaf and its one use", rows(shut.References))
	}

	// What no type has is not found, and what was not looked at is said.
	for symbol, want := range map[string]string{
		"testing.T.Nothing": "no symbol is named testing.T.Nothing in the 0 files that mention it",
		"leave.Shut":        ", and not every place .Shut is written was asked about: address it by the path, line and column of one",
	} {
		if refused := call(symbol).AssertCode(api.CodeNotFound).Err(); refused == nil || !strings.Contains(refused.Message, want) {
			t.Errorf("%s is refused with %+v, want in it %q", symbol, refused, want)
		}
	}
}

// TestTypeScriptReadsANameWhereItIsWritten runs the TypeScript server this
// repository installs, when it is installed.
func TestTypeScriptReadsANameWhereItIsWritten(t *testing.T) {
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
	dir := repository(t, map[string]string{
		"package.json":                  "{\"private\": true, \"type\": \"module\"}\n",
		"tsconfig.json":                 `{"compilerOptions": {"strict": true, "module": "esnext", "moduleResolution": "bundler", "noEmit": true}, "include": ["src/**/*.ts"]}` + "\n",
		"src/main.ts":                   "import * as dep from \"dep\";\n\nexport const made = dep.glue(\"a\", \"b\");\n",
		"src/kinds.ts":                  "class Base {\n  open() {}\n}\nclass Box extends Base {}\nclass Other {\n  open() {}\n}\nnew Other().open();\nconst other = new Other();\nother.open();\nconst box = new Box();\nbox.open();\n",
		"src/more.ts":                   "import * as dep from \"dep\";\n\nexport const more = dep.glue(\"c\", \"d\");\n",
		"node_modules/dep/package.json": "{\"name\": \"dep\", \"version\": \"1.0.0\", \"types\": \"index.d.ts\"}\n",
		"node_modules/dep/index.d.ts":   "export declare function glue(a: string, b: string): string;\n",
	})
	lsptest.Install(t, dir, "tsc")
	if err := os.WriteFile(filepath.Join(dir, "node_modules", ".bin", "tsc"), []byte("#!/bin/sh\nexec '"+tsc+"' \"$@\"\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	owner := nytetest.New(t).Owner()
	if status := owner.Call("code.status", params{"folder": dir, "path": "src/main.ts"}).Decode[served](""); len(status.Providers) != 1 || status.Providers[0].State != "ready" {
		t.Skipf("the TypeScript server here doesn't start: %+v", status.Providers)
	}

	if open := owner.Call("code.definition", params{"folder": dir, "symbol": "Box.open"}).Decode[defined](""); len(open.Definitions) != 1 || open.Definitions[0].Path != "src/kinds.ts" || open.Definitions[0].Line != 2 {
		t.Errorf("Box.open is defined at %+v, want the method Box has from Base", open.Definitions)
	}
	defined := owner.Call("code.definition", params{"folder": dir, "symbol": "dep.glue"}).Decode[defined]("")
	if len(defined.Definitions) != 1 || defined.Definitions[0].Path != "node_modules/dep/index.d.ts" || defined.Definitions[0].Line != 1 {
		t.Errorf("dep.glue is defined at %+v, want it in node_modules/dep/index.d.ts", defined.Definitions)
	}
	got := owner.Call("code.references", params{"folder": dir, "symbol": "dep.glue"}).Decode[referenced]("")
	want := []string{
		"node_modules/dep/index.d.ts:1:25 export declare function glue(a: string, b: string): string; (declaration)",
		"src/main.ts:3:25 export const made = dep.glue(\"a\", \"b\");",
		"src/more.ts:3:25 export const more = dep.glue(\"c\", \"d\");",
	}
	if !slices.Equal(rows(got.References), want) || !same(got.Answer, code.Answer{State: code.Complete, Provider: "typescript", Checked: "2 files mention glue; 2 uses here of what is declared outside the folder's own files, which are not searched"}) {
		t.Errorf("the references to dep.glue are\n%s\n%+v\nwant, complete,\n%s", strings.Join(rows(got.References), "\n"), got.Answer, strings.Join(want, "\n"))
	}
	refused := owner.Call("code.rename", params{"folder": dir, "symbol": "dep.glue", "new_name": "join"}).Decode[renamed]("")
	if want := (code.Answer{State: code.Unavailable, Provider: "typescript", Reason: "dep.glue is declared outside the folder's own files, in node_modules/dep/index.d.ts"}); !same(refused.Answer, want) || refused.Applied {
		t.Errorf("renaming dep.glue answers %+v, want %+v", refused, want)
	}
}

func TestShortNameSharedByMethodsRefusesRenameAndReferences(t *testing.T) {
	t.Parallel()
	needsGopls(t)
	dir := repository(t, map[string]string{
		"go.mod": "module example.com/short\n\ngo 1.24\n",
		"main.go": strings.Join([]string{
			"package short",
			"",
			"type A struct{}",
			"func (A) Close() {}",
			"",
			"type B struct{}",
			"func (B) Close() {}",
			"",
			"func use() { A{}.Close(); B{}.Close() }",
			"",
		}, "\n"),
	})
	owner := nytetest.New(t).Owner()

	for _, tc := range []struct {
		method string
		with   params
	}{
		{"code.rename", params{"folder": dir, "symbol": "Close", "new_name": "Shut", "plan": true}},
		{"code.references", params{"folder": dir, "symbol": "Close"}},
	} {
		err := owner.Call(tc.method, tc.with).AssertCode(api.CodeBadRequest).Err()
		if err == nil || !strings.Contains(err.Message, "A.Close") || !strings.Contains(err.Message, "B.Close") {
			t.Errorf("%s Close = %+v, want bad_request listing A.Close and B.Close", tc.method, err)
		}
	}
}

func TestFullMatchBesideMethodsNotesOthersOnQuestionsAndRefusesUnscopedEdit(t *testing.T) {
	t.Parallel()
	needsGopls(t)
	dir := repository(t, map[string]string{
		"go.mod": "module example.com/full\n\ngo 1.24\n",
		"main.go": strings.Join([]string{
			"package full",
			"",
			"func Close() {}",
			"",
			"type A struct{}",
			"func (A) Close() {}",
			"",
			"type B struct{}",
			"func (B) Close() {}",
			"",
			"func use() { Close(); A{}.Close(); B{}.Close() }",
			"",
		}, "\n"),
	})
	owner := nytetest.New(t).Owner()

	refs := owner.Call("code.references", params{"folder": dir, "symbol": "Close"}).Decode[referenced]("")
	if !strings.HasSuffix(refs.Answer.Checked, "2 other symbols end in Close") || len(refs.References) != 2 {
		t.Errorf("refs Close = %+v, %+v, want 2 rows for func Close and 2 other symbols noted", refs.References, refs.Answer)
	}
	def := owner.Call("code.definition", params{"folder": dir, "symbol": "Close"}).Decode[defined]("")
	if !strings.HasSuffix(def.Answer.Checked, "2 other symbols end in Close") || len(def.Definitions) != 1 || def.Definitions[0].Line != 3 {
		t.Errorf("def Close = %+v, %+v, want line 3 and 2 other symbols noted", def.Definitions, def.Answer)
	}
	shown := owner.Call("code.show", params{"folder": dir, "symbol": "Close"}).Decode[struct {
		Declarations []code.Declaration `json:"declarations"`
		Answer       code.Answer        `json:"answer"`
	}]("")
	if !strings.HasSuffix(shown.Answer.Checked, "2 other symbols end in Close") || len(shown.Declarations) != 1 || shown.Declarations[0].Line != 3 {
		t.Errorf("show Close = %+v, %+v, want line 3 and 2 other symbols noted", shown.Declarations, shown.Answer)
	}

	unscoped := owner.Call("code.rename", params{"folder": dir, "symbol": "Close", "new_name": "Shut", "plan": true}).AssertCode(api.CodeBadRequest).Err()
	if unscoped == nil || !strings.Contains(unscoped.Message, "main.go:3:") || !strings.Contains(unscoped.Message, "A.Close") || !strings.Contains(unscoped.Message, "B.Close") {
		t.Errorf("rename Close = %+v, want bad_request listing Close, A.Close and B.Close", unscoped)
	}
	scoped := owner.Call("code.rename", params{"folder": dir, "symbol": "main.go:Close", "new_name": "Shut", "plan": true}).Decode[renamed]("")
	if scoped.Answer.State != code.Complete || len(scoped.Changes) != 1 || scoped.Changes[0].Edits != 2 {
		t.Errorf("rename main.go:Close = %+v, want complete with 2 edits in main.go", scoped)
	}
}

func TestTwoOutsideSymbolsWrittenAlikeInOneFileAreRefusedAndLimitIsAGap(t *testing.T) {
	t.Parallel()
	needsGopls(t)
	var many strings.Builder
	many.WriteString("package outside\n\nimport \"io\"\n\n")
	for i := range 70 {
		fmt.Fprintf(&many, "var _%d io.Closer\n", i)
	}
	dir := repository(t, map[string]string{
		"go.mod": "module example.com/outside\n\ngo 1.24\n",
		"main.go": strings.Join([]string{
			"package outside",
			"",
			"import (",
			"\t\"io\"",
			"\t\"os\"",
			")",
			"",
			"func one(r io.Closer) { _ = r.Close() }",
			"func two(r *os.File)  { _ = r.Close() }",
			"",
		}, "\n"),
		"many.go": many.String(),
	})
	owner := nytetest.New(t).Owner()

	for _, method := range []string{"code.definition", "code.references"} {
		err := owner.Call(method, params{"folder": dir, "symbol": "r.Close"}).AssertCode(api.CodeBadRequest).Err()
		if err == nil || !strings.Contains(err.Message, "written at main.go:8:") || !strings.Contains(err.Message, "written at main.go:9:") {
			t.Errorf("%s r.Close = %+v, want bad_request listing both places in main.go", method, err)
		}
	}

	closer := owner.Call("code.definition", params{"folder": dir, "symbol": "io.Closer"}).Decode[defined]("")
	if closer.Answer.State != code.Complete || !strings.HasSuffix(closer.Answer.Checked, "read at 64 of the 71 places it is written") {
		t.Errorf("def io.Closer = %+v, want complete with read at 64 of the 71 places it is written", closer.Answer)
	}
}

func TestPackageQualifiedNameUsedManyTimesAndMethodCallsThroughInterfaceAndTypes(t *testing.T) {
	t.Parallel()
	needsGopls(t)
	owner := nytetest.New(t).Owner()

	// 80 places of one lib.Open across 10 files: both refs and rename are complete.
	single := map[string]string{
		"go.mod":      "module example.com/big\n\ngo 1.24\n",
		"pkg1/lib.go": "package lib\n\nfunc Open() {}\n",
	}
	for i := range 10 {
		var b strings.Builder
		b.WriteString("package app\n\nimport \"example.com/big/pkg1\"\n\n")
		fmt.Fprintf(&b, "func call%d() {\n", i)
		for range 8 {
			b.WriteString("\tlib.Open()\n")
		}
		b.WriteString("}\n")
		single[fmt.Sprintf("app/use%d.go", i)] = b.String()
	}
	singleDir := repository(t, single)
	refs := owner.Call("code.references", params{"folder": singleDir, "symbol": "lib.Open"}).Decode[referenced]("")
	if refs.Answer.State != code.Complete || len(refs.References) != 81 {
		t.Errorf("refs lib.Open = %d rows, %+v; want 81 rows, complete", len(refs.References), refs.Answer)
	}
	plan := owner.Call("code.rename", params{"folder": singleDir, "symbol": "lib.Open", "new_name": "Start", "plan": true}).Decode[renamed]("")
	if plan.Answer.State != code.Complete || len(plan.Changes) != 11 {
		t.Errorf("rename lib.Open = %d files, %+v; want 11 files, complete", len(plan.Changes), plan.Answer)
	}

	// 80 places of lib.Open with a second unused Open declaration: questions stay
	// complete with the sample count, while edits treat the unsampled places as a gap.
	extra := maps.Clone(single)
	extra["pkg2/other.go"] = "package lib2\n\nfunc Open() {}\n"
	extraDir := repository(t, extra)
	extraRefs := owner.Call("code.references", params{"folder": extraDir, "symbol": "lib.Open"}).Decode[referenced]("")
	if extraRefs.Answer.State != code.Complete || len(extraRefs.References) != 81 || !strings.HasSuffix(extraRefs.Answer.Checked, "read at 64 of the 80 places it is written") {
		t.Errorf("refs lib.Open (2 decls) = %d rows, %+v; want 81 rows, complete, read at 64 of 80", len(extraRefs.References), extraRefs.Answer)
	}
	extraPlan := owner.Call("code.rename", params{"folder": extraDir, "symbol": "lib.Open", "new_name": "Start", "plan": true}).Decode[renamed]("")
	if extraPlan.Answer.State != code.Partial || extraPlan.Applied || !slices.ContainsFunc(extraPlan.Answer.Unchecked, func(g code.Unchecked) bool {
		return g.Why == "read at 64 of the 80 places it is written"
	}) {
		t.Errorf("rename lib.Open (2 decls) = %+v; want partial, not applied, gap for read at 64 of 80", extraPlan.Answer)
	}

	// 80 places of one lib.Open and 1 of another: refused for rename and refs.
	both := maps.Clone(single)
	both["pkg2/lib.go"] = "package lib\n\nfunc Open() {}\n"
	both["other/other.go"] = "package other\n\nimport \"example.com/big/pkg2\"\n\nfunc callOther() { lib.Open() }\n"
	bothDir := repository(t, both)
	for _, tc := range []struct {
		method string
		with   params
	}{
		{"code.rename", params{"folder": bothDir, "symbol": "lib.Open", "new_name": "Start", "plan": true}},
		{"code.references", params{"folder": bothDir, "symbol": "lib.Open"}},
	} {
		err := owner.Call(tc.method, tc.with).AssertCode(api.CodeBadRequest).Err()
		if err == nil || !strings.Contains(err.Message, "pkg1/lib.go") || !strings.Contains(err.Message, "pkg2/lib.go") {
			t.Errorf("%s lib.Open (2 symbols) = %+v, want bad_request listing pkg1/lib.go and pkg2/lib.go", tc.method, err)
		}
	}

	// Interface and two implementing types called through the same variable name x.Close.
	ifaceDir := repository(t, map[string]string{
		"go.mod": "module example.com/iface\n\ngo 1.24\n",
		"iface.go": strings.Join([]string{
			"package iface",
			"",
			"type Closer interface { Close() error }",
			"",
			"type A struct{}",
			"func (A) Close() error { return nil }",
			"",
			"type B struct{}",
			"func (B) Close() error { return nil }",
			"",
			"func throughInterface(x Closer) { _ = x.Close() }",
			"func throughA(x A)              { _ = x.Close() }",
			"func throughB(x B)              { _ = x.Close() }",
			"",
		}, "\n"),
	})
	for _, tc := range []struct {
		method string
		with   params
	}{
		{"code.rename", params{"folder": ifaceDir, "symbol": "x.Close", "new_name": "Shut", "plan": true}},
		{"code.references", params{"folder": ifaceDir, "symbol": "x.Close"}},
	} {
		err := owner.Call(tc.method, tc.with).AssertCode(api.CodeBadRequest).Err()
		if err == nil || !strings.Contains(err.Message, "iface.go:3:") || !strings.Contains(err.Message, "iface.go:6:") || !strings.Contains(err.Message, "iface.go:9:") {
			t.Errorf("%s x.Close = %+v, want bad_request listing Closer.Close, A.Close and B.Close", tc.method, err)
		}
	}
}
