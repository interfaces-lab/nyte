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

	"github.com/interfaces-lab/nyte/server/internal/lsptest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/modules/code"
)

// faults is a Go module gopls finds things in: an analyzer's finding with
// two fixes, two findings at one place, one with one fix and one with none;
// a file gofmt would change and one it would not; and, in a package of its
// own, imports to put in order.
var faults = map[string]string{
	"go.mod": "module example.com/faults\n\ngo 1.24\n",
	"vet.go": `package faults

import "fmt"

func Report(names []string) {
	fmt.Printf("%d names\n", "three")
}

func Sum(xs []int) int {
	var total interface{} = 0
	ys := xs[1:len(xs)]
	return len(ys) + total.(int)
}

func Conv(i int) string {
	return string(i)
}
`,
	"odd.go":     "package faults\n\nfunc   Odd(xs []int)   int {\n\tif len(xs) == 0 { return 0 }\n\treturn xs[0]\n}\n",
	"even.go":    "package faults\n\nfunc Even() int { return 2 }\n",
	"im/roll.go": "package im\n\nimport (\n\t\"os\"\n\t\"fmt\"\n)\n\nfunc Roll() int {\n\tfmt.Println(1)\n\treturn rand.Intn(6)\n}\n",
}

// spotted is the line and column, from 1, of the first place a text has
// another in.
func spotted(t *testing.T, text, of string) (line, column int) {
	t.Helper()
	before, _, found := strings.Cut(text, of)
	if !found {
		t.Fatalf("%q is not in the text", of)
	}
	return strings.Count(before, "\n") + 1, len(before) - strings.LastIndex(before, "\n")
}

func TestGoplsFixesWhatItFindsFormatsAndPutsImportsInOrder(t *testing.T) {
	t.Parallel()
	needsGopls(t)
	dir := repository(t, faults)
	owner := nytetest.New(t).Owner()
	call := func(method string, with params) acted {
		t.Helper()
		with["folder"] = dir
		return owner.Call(method, with).Decode[acted]("")
	}
	before := files(t, dir)
	finding := func(of string) params {
		line, column := spotted(t, faults["vet.go"], of)
		return params{"path": "vet.go", "line": line, "column": column}
	}
	titles := func(got acted) []string {
		var titles []string
		for _, action := range got.Actions {
			titles = append(titles, action.Title)
		}
		return titles
	}

	// One finding with two fixes, and two findings at one place with a fix
	// each: both are listed, and the one named is taken.
	conversion := call("code.fix", finding("string(i)"))
	if conversion.Answer.State != code.Unavailable || !slices.Equal(titles(conversion), []string{"Convert single rune to string (preserves behavior)", "Format number as decimal (changes behavior)"}) || conversion.Actions[0].Fixes == "" {
		t.Errorf("a finding with two fixes answers %+v, want both listed", conversion)
	}
	chosen := finding("string(i)")
	chosen["title"], chosen["plan"] = "Format number as decimal (changes behavior)", true
	plan := call("code.fix", chosen)
	if !strings.Contains(diffs(plan), "-\treturn string(i)\n+\treturn fmt.Sprintf(\"%d\", i)\n") || plan.Answer.State != code.Complete {
		t.Errorf("the fix named plans %+v, want the conversion written as a number", plan)
	}
	slice := call("code.fix", finding("len(xs)]"))
	if slice.Answer.State != code.Unavailable || !slices.Equal(titles(slice), []string{"Remove 'len(xs)'", "Simplify slice expression"}) {
		t.Errorf("two findings at one place answer %+v, want the fix of each listed", slice)
	}
	coded := finding("len(xs)]")
	coded["code"], coded["plan"] = "S1010", true
	if one := call("code.fix", coded); !strings.Contains(diffs(one), "-\tys := xs[1:len(xs)]\n+\tys := xs[1:]\n") {
		t.Errorf("the finding named by its code plans %+v, want its one fix", one)
	}
	// One fix is taken, which gopls has for an analyzer's finding only once
	// it was brought to finish checking.
	single := finding("interface{}")
	single["plan"] = true
	only := call("code.fix", single)
	if !strings.Contains(diffs(only), "-\tvar total interface{} = 0\n+\tvar total any = 0\n") || only.Answer.State != code.Complete {
		t.Errorf("a finding with one fix plans %+v, want it taken", only)
	}
	if none := call("code.fix", finding("%d names")); none.Answer.State != code.Unavailable || none.Answer.Reason != "gopls offers no action of kind quickfix at vet.go:6:14-6:16 for printf" {
		t.Errorf("a finding gopls has no fix for answers %+v", none)
	}
	sameFiles(t, "after fixes were listed and planned", files(t, dir), before)

	// gopls writes default as the code of a finding its analyzer puts in no
	// category, which says nothing: the finding is listed without a code,
	// and one that has a code keeps it.
	var named []string
	for _, d := range owner.Call("code.check", params{"folder": dir, "paths": []string{"vet.go", "im/roll.go"}, "severity": "hint"}).Decode[checked]("").Diagnostics {
		named = append(named, fmt.Sprintf("%s:%d %s(%s)", d.Path, d.Line, d.Source, d.Code))
	}
	for _, want := range []string{"vet.go:6 printf()", "vet.go:16 stringintconv()", "im/roll.go:10 compiler(UndeclaredName)"} {
		if !slices.Contains(named, want) {
			t.Errorf("the findings are named %q, want %q among them", named, want)
		}
	}

	delete(chosen, "plan")
	chosen["expect"] = plan.ID
	if done := call("code.fix", chosen); !done.Applied || !strings.Contains(files(t, dir)["vet.go"], "return fmt.Sprintf(\"%d\", i)") {
		t.Errorf("the fix answers %+v and leaves\n%s", done, files(t, dir)["vet.go"])
	}
	// Everything gopls fixes in one go in a file is few of its fixes.
	all := call("code.fix", params{"path": "vet.go", "plan": true})
	if !strings.Contains(diffs(all), "-\tys := xs[1:len(xs)]\n+\tys := xs[1:]\n") || strings.Contains(diffs(all), "any") || all.Answer.Checked != "1 file: 1 to change, 0 as they are" {
		t.Errorf("fixing all in a file plans %+v, want the slice simplified and nothing else", all)
	}

	// A folder is formatted in one call, which says what was formatted
	// already.
	formatted := call("code.format", params{"paths": []string{"."}, "plan": true})
	if len(formatted.Changes) != 2 || formatted.Changes[0].Path != "im/roll.go" || formatted.Changes[1].Path != "odd.go" || formatted.Unchanged != 3 || !strings.Contains(diffs(formatted), "-func   Odd(xs []int)   int {\n-\tif len(xs) == 0 { return 0 }\n+func Odd(xs []int) int {\n+\tif len(xs) == 0 {\n+\t\treturn 0\n+\t}\n") {
		t.Errorf("formatting the module plans %+v, want the two files gofmt changes and three as they are", formatted)
	}
	imports := call("code.imports", params{"paths": []string{"im"}, "plan": true})
	if want := "@@ -1,8 +1,8 @@\n package im\n \n import (\n-\t\"os\"\n \t\"fmt\"\n+\t\"math/rand\"\n )\n"; !strings.Contains(diffs(imports), want) || imports.Answer.State != code.Complete {
		t.Errorf("putting the imports in order plans\n%s\nwant\n%s", diffs(imports), want)
	}
	if applied := call("code.imports", params{"paths": []string{"im"}, "expect": imports.ID}); !applied.Applied {
		t.Errorf("putting the imports in order answers %+v", applied)
	}
	vet := exec.CommandContext(t.Context(), "go", "build", "./im/")
	vet.Dir = dir
	if out, err := vet.CombinedOutput(); err != nil {
		t.Errorf("the package does not build with its imports in order: %v\n%s", err, out)
	}
}

// wares is a TypeScript project tsc finds things in: a class that lacks the
// members of the interface it names, a name another file exports, a call
// with an argument too many, and an import nothing uses.
var wares = map[string]string{
	"package.json":  "{\"private\": true}\n",
	"tsconfig.json": `{"compilerOptions": {"strict": true, "module": "esnext", "moduleResolution": "bundler", "noEmit": true}, "include": ["*.ts"]}` + "\n",
	"shapes.ts":     "export interface Shape {\n  area(): number;\n}\n\nexport class Rect implements Shape {\n  constructor(public w: number, public h: number) {}\n  area(): number {\n    return this.w * this.h;\n  }\n}\n\nexport function size(s: Shape): number {\n  return s.area();\n}\n",
	"circle.ts":     "import { Shape } from \"./shapes\";\n\nexport class Circle implements Shape {\n  constructor(public r: number) {}\n}\n",
	"auto.ts":       "export const r = new Rect(1, 2);\nexport const n = size(r);\n",
	"calls.ts":      "import { size, Rect, Shape } from \"./shapes\";\n\nexport const n = size(new Rect(1, 2), 3);\n",
	"loose.ts":      "export function loose(a:number,b:number){\n  if(a>b){\n    return a\n  }\n  return   b;\n}\n",
}

func typescriptProject(t *testing.T, tree map[string]string) string {
	t.Helper()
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
	dir := repository(t, tree)
	lsptest.Install(t, dir, "tsc")
	if err := os.WriteFile(filepath.Join(dir, "node_modules", ".bin", "tsc"), []byte("#!/bin/sh\nexec '"+tsc+"' \"$@\"\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	return dir
}

func TestTypeScriptFixesWhatItFindsAndSaysWhatItHasNoFixFor(t *testing.T) {
	t.Parallel()
	dir := typescriptProject(t, wares)
	owner := nytetest.New(t).Owner()
	if status := owner.Call("code.status", params{"folder": dir, "path": "auto.ts"}).Decode[served](""); len(status.Providers) != 1 || status.Providers[0].State != "ready" {
		t.Skipf("the TypeScript server here doesn't start: %+v", status.Providers)
	}
	call := func(method string, with params) acted {
		t.Helper()
		with["folder"] = dir
		return owner.Call(method, with).Decode[acted]("")
	}
	before := files(t, dir)
	indents := "the TypeScript server indents the lines it adds by 4 spaces, whatever the file is indented by"

	// A name another file exports: two fixes, and the one named is taken.
	name := params{"path": "auto.ts", "line": 1, "column": 22}
	two := call("code.fix", name)
	if two.Answer.State != code.Unavailable || len(two.Actions) != 2 || two.Actions[0].Title != "Add all missing imports" || two.Actions[1].Title != "Add import from \"./shapes\"" {
		t.Errorf("a name another file exports answers %+v, want the two fixes listed", two)
	}
	name["title"], name["plan"] = "Add import from \"./shapes\"", true
	plan := call("code.fix", name)
	if want := "@@ -1,2 +1,4 @@\n+import { Rect } from \"./shapes\";\n+\n export const r = new Rect(1, 2);\n"; !strings.Contains(diffs(plan), want) || !same(plan.Answer, code.Answer{State: code.Complete, Provider: "typescript"}) {
		t.Errorf("the fix named plans %+v, want the import:\n%s", plan, want)
	}
	delete(name, "plan")
	name["expect"] = plan.ID
	if done := call("code.fix", name); !done.Applied || !strings.HasPrefix(files(t, dir)["auto.ts"], "import { Rect } from \"./shapes\";\n") {
		t.Errorf("the fix answers %+v and leaves %q", done, files(t, dir)["auto.ts"])
	}
	// A call with an argument too many has no fix, which is the answer.
	line, column := spotted(t, wares["calls.ts"], "3);")
	if none := call("code.fix", params{"path": "calls.ts", "line": line, "column": column}); none.Applied || !same(none.Answer, code.Answer{State: code.Unavailable, Provider: "typescript", Reason: "typescript offers no action of kind quickfix at calls.ts:3:39-3:40 for ts(2554)"}) {
		t.Errorf("a finding tsc has no fix for answers %+v", none)
	}

	// A class that lacks what its interface has is implemented by the fix
	// for that finding, by either name.
	implement := call("code.implement", params{"symbol": "circle.ts:Circle", "plan": true})
	if want := "   constructor(public r: number) {}\n+    area(): number {\n+        throw new Error(\"Method not implemented.\");\n+    }\n }\n"; !strings.Contains(diffs(implement), want) || implement.Leaves != indents || implement.Answer.State != code.Complete {
		t.Errorf("implementing the interface a class names plans %+v, want its member added:\n%s", implement, want)
	}
	if fix := call("code.fix", params{"path": "circle.ts", "line": 3, "column": 14, "plan": true}); fix.ID != implement.ID {
		t.Errorf("the fix for the finding plans %+v, want the edit %s", fix, implement.ID)
	}
	if whole := call("code.implement", params{"symbol": "shapes.ts:Rect"}); whole.Answer.State != code.Unavailable || whole.Answer.Reason != "typescript finds nothing with the code 2420 at shapes.ts:5:14, and implements an interface only as the fix for that; code.check lists what it finds" {
		t.Errorf("implementing at a class that lacks nothing answers %+v", whole)
	}

	// Imports are put in order by the kind the TypeScript servers have for
	// it, and a file is formatted by its own indentation.
	imports := call("code.imports", params{"paths": []string{"calls.ts", "shapes.ts"}, "plan": true})
	if want := "-import { size, Rect, Shape } from \"./shapes\";\n+import { Rect, size } from \"./shapes\";\n"; !strings.Contains(diffs(imports), want) || imports.Unchanged != 1 {
		t.Errorf("putting imports in order plans %+v, want the unused one gone and the rest sorted:\n%s", imports, want)
	}
	formatted := call("code.format", params{"paths": []string{"loose.ts", "calls.ts"}, "plan": true})
	if want := "-export function loose(a:number,b:number){\n-  if(a>b){\n+export function loose(a: number, b: number) {\n+  if (a > b) {\n     return a\n   }\n-  return   b;\n+  return b;\n"; !strings.Contains(diffs(formatted), want) || len(formatted.Changes) != 1 || formatted.Unchanged != 1 {
		t.Errorf("formatting plans %+v, want the one file changed, by its own two spaces:\n%s", formatted, want)
	}
	after := files(t, dir)
	after["auto.ts"] = before["auto.ts"]
	sameFiles(t, "after plans", after, before)
}

func TestGoplsImplementsAnInterfaceAndGeneratesATestAndAStructsFields(t *testing.T) {
	t.Parallel()
	needsGopls(t)
	tree := map[string]string{
		"other/sized.go":     "package other\n\ntype Sized interface{ Size() int }\n",
		"store/container.go": "package store\n\ntype Sized interface{ Size() int }\n\ntype Container[T any] interface {\n\tPut(v T)\n\tGet() T\n}\n\ntype Config struct {\n\tName    string\n\tRetries int\n}\n\nfunc Fresh() Config {\n\treturn Config{}\n}\n",
	}
	maps.Copy(tree, goods)
	dir := repository(t, tree)
	owner := nytetest.New(t).Owner()
	call := func(method string, with params) acted {
		t.Helper()
		with["folder"] = dir
		return owner.Call(method, with).Decode[acted]("")
	}
	before := files(t, dir)

	// A short name is the one interface that ends in it, and one that two
	// packages have is listed and not taken.
	short := call("code.implement", params{"symbol": "Circle", "interface": "Shape", "plan": true})
	if want := "+// Area implements [Shape].\n+func (c *Circle) Area() float64 {\n+\tpanic(\"unimplemented\")\n+}\n"; !strings.Contains(diffs(short), want) || !strings.Contains(diffs(short), "func (c *Circle) Perimeter() float64 {") || short.Answer.State != code.Complete {
		t.Errorf("implementing Shape by its short name plans %+v, want its two methods on Circle", short)
	}
	full := call("code.implement", params{"symbol": "Circle", "interface": "example.com/goods.Shape", "plan": true})
	if full.ID != short.ID {
		t.Errorf("the name in full plans %s and the short one %s, want one edit", full.ID, short.ID)
	}
	several := call("code.implement", params{"symbol": "Circle", "interface": "Sized"})
	if several.Applied || several.Answer.State != code.Unavailable || len(several.Inputs) != 1 || several.Inputs[0].Name != "interface" || several.Inputs[0].Error != "Sized names 2 things; give one in full" || !slices.Equal(several.Inputs[0].Options, []string{"example.com/goods/other.Sized", "example.com/goods/store.Sized"}) {
		t.Errorf("a name two packages have answers %+v, want both listed and none taken", several)
	}
	if missing := call("code.implement", params{"symbol": "Circle"}); missing.Answer.State != code.Unavailable || len(missing.Inputs) != 1 || missing.Inputs[0].Name != "interface" || missing.Inputs[0].Error != "not given" || missing.Inputs[0].Default != "error" {
		t.Errorf("implementing with no interface answers %+v, want it asked for", missing)
	}
	// A generic interface is implemented for the types given, in order.
	if untyped := call("code.implement", params{"symbol": "Circle", "interface": "Container"}); untyped.Answer.State != code.Unavailable || len(untyped.Inputs) != 1 || untyped.Inputs[0].Name != "type_arguments" {
		t.Errorf("a generic interface with no type answers %+v, want the type asked for", untyped)
	}
	generic := call("code.implement", params{"symbol": "Circle", "interface": "Container", "type_arguments": []string{"string"}, "plan": true})
	if !strings.Contains(diffs(generic), "func (c *Circle) Get() string {") || !strings.Contains(diffs(generic), "func (c *Circle) Put(v string) {") {
		t.Errorf("implementing a generic interface for string plans\n%s\nwant its methods written for string", diffs(generic))
	}
	if refused := call("code.implement", params{"symbol": "Circle", "interface": "example.com/goods.Rect"}); refused.Answer.State != code.Unavailable || len(refused.Inputs) != 1 || refused.Inputs[0].Error != "example.com/goods.Rect is not an interface" {
		t.Errorf("implementing what is no interface answers %+v, want what gopls said of it", refused)
	}

	// A test is written for a function with none, into the test file there
	// is, and into one that is made. For one that has a test gopls writes
	// another of the same name, which the answer says.
	leaves := "gopls writes the test whether or not one of its name is there, and two of one name do not build"
	fresh := call("code.generate", params{"symbol": "Use", "what": "test", "plan": true})
	if !strings.Contains(diffs(fresh), "+func TestUse(t *testing.T) {\n") || len(fresh.Changes) != 1 || fresh.Changes[0].Path != "price_test.go" || fresh.Leaves != leaves || fresh.Answer.State != code.Complete {
		t.Errorf("generating a test for a function with none plans %+v, want TestUse in the test file", fresh)
	}
	made := call("code.generate", params{"symbol": "Fresh", "what": "test", "plan": true})
	if len(made.Changes) != 1 || made.Changes[0].Path != "store/container_test.go" || made.Changes[0].Operation != "create" || !strings.Contains(diffs(made), "+package store_test\n+\n+import (\n") || !strings.Contains(diffs(made), "+func TestFresh(t *testing.T) {\n") {
		t.Errorf("generating a test in a package with no test file plans %+v, want the file made, formatted", made)
	}
	twice := call("code.generate", params{"symbol": "Total", "what": "test", "plan": true})
	if !strings.Contains(diffs(twice), "+func TestTotal(t *testing.T) {\n") || twice.Leaves != leaves {
		t.Errorf("generating a test where one is plans %+v, want the second TestTotal shown and said", twice)
	}
	line, column := spotted(t, tree["store/container.go"], "Config{}")
	fill := call("code.generate", params{"path": "store/container.go", "line": line, "column": column, "what": "fill", "plan": true})
	if want := "-\treturn Config{}\n+\treturn Config{\n+\t\tName:    \"\",\n+\t\tRetries: 0,\n+\t}\n"; !strings.Contains(diffs(fill), want) {
		t.Errorf("filling a struct literal plans\n%s\nwant\n%s", diffs(fill), want)
	}
	sameFiles(t, "after plans", files(t, dir), before)

	for method, with := range map[string]params{
		"code.implement": {"symbol": "Circle", "interface": "Shape", "expect": short.ID},
		"code.generate":  {"symbol": "Fresh", "what": "test", "expect": made.ID},
	} {
		if done := call(method, with); !done.Applied {
			t.Errorf("%s answers %+v, want it applied as planned", method, done)
		}
	}
	vet := exec.CommandContext(t.Context(), "go", "vet", "./...")
	vet.Dir = dir
	if out, err := vet.CombinedOutput(); err != nil {
		t.Errorf("go vet finds the result broken: %v\n%s", err, out)
	}
}

// offlineModules is a Go module that requires two modules, calls a function
// of one that has a known weakness, and an environment in which the go
// command and govulncheck reach nothing but this machine: the module cache
// as the proxy, and the advisories in testdata as the database. It skips
// the test when the cache lacks the versions.
func offlineModules(t *testing.T, environment ...string) string {
	t.Helper()
	needsGopls(t)
	gopls, err := exec.LookPath("gopls")
	if err != nil {
		t.Fatal(err)
	}
	listed, err := exec.CommandContext(t.Context(), "go", "env", "GOMODCACHE").Output()
	if err != nil {
		t.Fatal(err)
	}
	cache := filepath.Join(strings.TrimSpace(string(listed)), "cache", "download")
	for _, needed := range []string{"golang.org/x/text/@v/v0.3.0.zip", "golang.org/x/text/@v/v0.3.8.zip", "golang.org/x/sync/@v/v0.1.0.mod"} {
		if _, err := os.Stat(filepath.Join(cache, needed)); err != nil {
			t.Skipf("the module cache has no %s", needed)
		}
	}
	database, err := filepath.Abs(filepath.Join("testdata", "vulndb"))
	if err != nil {
		t.Fatal(err)
	}
	dir := repository(t, map[string]string{
		"go.mod":  "module example.com/gomod\n\ngo 1.24\n\nrequire (\n\tgolang.org/x/sync v0.1.0\n\tgolang.org/x/text v0.3.0\n)\n",
		"go.sum":  "golang.org/x/sync v0.1.0 h1:wsuoTGHzEhffawBOhz5CYhcrV4IdKZbEyZjBMuTp12o=\ngolang.org/x/sync v0.1.0/go.mod h1:RxMgew5VJxzue5/jJTE5uejpjVlOe/izrB70Jof72aM=\ngolang.org/x/text v0.3.0 h1:g61tztE5qeGQ89tm6NTjjM9VPIm088od1l6aSorWRWg=\ngolang.org/x/text v0.3.0/go.mod h1:NqM8EUOU14njkJ3fqMW+pc6Ldnwhi/IjpwHt7yyuwOQ=\n",
		"main.go": "package main\n\nimport (\n\t\"fmt\"\n\t\"os\"\n\n\t\"golang.org/x/text/language\"\n)\n\nfunc main() {\n\ttags, _, err := language.ParseAcceptLanguage(os.Args[1])\n\tfmt.Println(tags, err)\n}\n",
	})
	lsptest.Install(t, dir, "gopls")
	env := append([]string{"GOPROXY=file://" + cache, "GOSUMDB=off", "GOVULNDB=file://" + database}, environment...)
	if err := os.WriteFile(filepath.Join(dir, "node_modules", ".bin", "gopls"), []byte("#!/bin/sh\n"+strings.Join(env, " ")+" exec '"+gopls+"' \"$@\"\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	return dir
}

func TestGoplsListsAndChangesWhatAModuleDependsOn(t *testing.T) {
	t.Parallel()
	dir := offlineModules(t)
	owner := nytetest.New(t).Owner()
	before := files(t, dir)

	first := owner.Call("code.deps", params{"folder": dir})
	listed := first.Decode[depended]("")
	if len(listed.Upgrades) != 2 || listed.Upgrades[0].Module != "golang.org/x/sync" || listed.Upgrades[0].Version != "v0.1.0" || listed.Upgrades[0].Latest == "" || listed.Upgrades[0].Line != 6 || listed.Upgrades[1].Module != "golang.org/x/text" || listed.Upgrades[1].Version != "v0.3.0" || listed.Upgrades[1].Text != "golang.org/x/text v0.3.0" {
		t.Errorf("the upgrades are %+v, want one for each of the two modules, with the newest version the proxy has", listed.Upgrades)
	}
	if len(listed.Vulnerabilities) != 2 || listed.Vulnerabilities[0].ID != "GO-2021-0113" || listed.Vulnerabilities[0].Reach != "called" || listed.Vulnerabilities[0].Fixed != "v0.3.7" || listed.Vulnerabilities[0].Calls != "golang.org/x/text/language.ParseAcceptLanguage" || listed.Vulnerabilities[0].At == nil || listed.Vulnerabilities[0].At.Location != (code.Location{Path: "main.go", Line: 11, Column: 46, Text: "tags, _, err := language.ParseAcceptLanguage(os.Args[1])"}) {
		t.Errorf("the vulnerabilities are %+v, want the two the database has for the version, each with the call that reaches it", listed.Vulnerabilities)
	}
	if !same(listed.Answer, code.Answer{State: code.Complete, Provider: "gopls", Checked: "2 upgrades, 2 vulnerabilities"}) {
		t.Errorf("the answer is %+v, want it complete", listed.Answer)
	}
	if again := owner.Call("code.deps", params{"folder": dir, "path": "main.go"}); string(first.JSON().Raw("")) != string(again.JSON().Raw("")) {
		t.Errorf("the same list answered\n%s\nand then\n%s", first.JSON().Raw(""), again.JSON().Raw(""))
	}
	sameFiles(t, "after the dependencies were listed", files(t, dir), before)

	// An upgrade is planned as the diff of go.mod and go.sum, and gopls
	// writes neither behind the plan.
	upgrade := params{"folder": dir, "module": "golang.org/x/text", "version": "v0.3.8", "plan": true}
	plan := owner.Call("code.upgrade", upgrade).Decode[acted]("")
	want := "diff --git a/go.mod b/go.mod\n--- a/go.mod\n+++ b/go.mod\n@@ -4,5 +4,5 @@\n \n require (\n \tgolang.org/x/sync v0.1.0\n-\tgolang.org/x/text v0.3.0\n+\tgolang.org/x/text v0.3.8\n )\ndiff --git a/go.sum b/go.sum\n--- a/go.sum\n+++ b/go.sum\n@@ -2,3 +2,5 @@\n golang.org/x/sync v0.1.0/go.mod h1:RxMgew5VJxzue5/jJTE5uejpjVlOe/izrB70Jof72aM=\n golang.org/x/text v0.3.0 h1:g61tztE5qeGQ89tm6NTjjM9VPIm088od1l6aSorWRWg=\n golang.org/x/text v0.3.0/go.mod h1:NqM8EUOU14njkJ3fqMW+pc6Ldnwhi/IjpwHt7yyuwOQ=\n+golang.org/x/text v0.3.8 h1:nAL+RVCQ9uMn3vJZbV+MRnydTJFPf8qqY42YiA6MrqY=\n+golang.org/x/text v0.3.8/go.mod h1:E6s5w1FMmriuDzIBO73fBruAKo1PCIq6d2Q6DHfQ8WQ=\n"
	if diffs(plan) != want || plan.Applied || !same(plan.Answer, code.Answer{State: code.Complete, Provider: "gopls"}) {
		t.Errorf("the plan to upgrade is %+v, want\n%s", plan, want)
	}
	sameFiles(t, "after an upgrade was planned", files(t, dir), before)
	if gone := owner.Call("code.upgrade", params{"folder": dir, "module": "golang.org/x/text", "version": "v9.9.9"}).Decode[acted](""); gone.Applied || gone.Answer.State != code.Unavailable || !strings.Contains(gone.Answer.Reason, "golang.org/x/text@v9.9.9") {
		t.Errorf("a version that is not there answers %+v, want what gopls said of it", gone)
	}
	tidy := owner.Call("code.tidy", params{"folder": dir, "plan": true}).Decode[acted]("")
	if !strings.Contains(diffs(tidy), "-\tgolang.org/x/sync v0.1.0\n") || !strings.Contains(diffs(tidy), "+require golang.org/x/text v0.3.0\n") || len(tidy.Changes) != 2 {
		t.Errorf("tidying plans %+v, want the module nothing uses gone from go.mod and go.sum", tidy)
	}
	sameFiles(t, "after tidying was planned", files(t, dir), before)

	delete(upgrade, "plan")
	upgrade["expect"] = plan.ID
	done := owner.Call("code.upgrade", upgrade).Decode[acted]("")
	after := files(t, dir)
	if !done.Applied || !strings.Contains(after["go.mod"], "golang.org/x/text v0.3.8") {
		t.Errorf("the upgrade answers %+v and leaves %q", done, after["go.mod"])
	}
	build := exec.CommandContext(t.Context(), "go", "build", "./...")
	build.Dir, build.Env = dir, append(os.Environ(), "GOFLAGS=-mod=readonly", "GOPROXY=off", "GOSUMDB=off")
	if out, err := build.CombinedOutput(); err != nil {
		t.Errorf("the module does not build after the upgrade: %v\n%s", err, out)
	}
	// With go.sum gone, gopls would write it itself: nothing is run.
	if err := os.Rename(filepath.Join(dir, "go.sum"), filepath.Join(dir, "go.sum.kept")); err != nil {
		t.Fatal(err)
	}
	if bare := owner.Call("code.tidy", params{"folder": dir, "plan": true}).Decode[acted](""); bare.Answer.State != code.Unavailable || !strings.HasPrefix(bare.Answer.Reason, "go.sum is not there, and gopls writes it itself") {
		t.Errorf("tidying with no go.sum answers %+v, want nothing run", bare)
	}
	if _, err := os.Stat(filepath.Join(dir, "go.sum")); err == nil {
		t.Error("go.sum was written behind a plan")
	}
	if err := os.Rename(filepath.Join(dir, "go.sum.kept"), filepath.Join(dir, "go.sum")); err != nil {
		t.Fatal(err)
	}
	// The upgrade is past the weaknesses.
	if fixed := owner.Call("code.deps", params{"folder": dir, "what": []string{"vulnerabilities"}}).Decode[depended](""); len(fixed.Vulnerabilities) != 0 || fixed.Answer.State != code.Complete || fixed.Answer.Checked != "0 vulnerabilities" {
		t.Errorf("after the upgrade the vulnerabilities are %+v, want none", fixed)
	}
	// gopls checks for them only in files that are saved.
	document := owner.Watch("documents.open", params{"folder": dir, "path": "main.go"})
	owner.Call("documents.change", params{"folder": dir, "path": "main.go", "version": document.Next().Decode[int]("version"), "changes": []params{{"text": after["main.go"] + "\n// unsaved\n"}}}).AssertOK()
	if unsaved := owner.Call("code.deps", params{"folder": dir, "what": []string{"vulnerabilities"}}).Decode[depended](""); unsaved.Answer.State != code.Partial || len(unsaved.Answer.Unchecked) != 1 || unsaved.Answer.Unchecked[0].What != "vulnerabilities" || !strings.Contains(unsaved.Answer.Unchecked[0].Why, "must be saved") {
		t.Errorf("with a file unsaved the vulnerabilities answer %+v, want what gopls said", unsaved)
	}
}

func TestGoplsSaysWhatItCannotReach(t *testing.T) {
	t.Parallel()
	dir := offlineModules(t, "GOPROXY=off", "GOVULNDB=file:///nowhere")
	owner := nytetest.New(t).Owner()
	before := files(t, dir)

	listed := owner.Call("code.deps", params{"folder": dir}).Decode[depended]("")
	if listed.Answer.State != code.Partial || len(listed.Answer.Unchecked) != 2 || !listed.Answer.Unchecked[0].Same(code.Unchecked{What: "upgrades", Why: "gopls found none, and finds none and says nothing when it cannot reach the module proxy"}) || listed.Answer.Unchecked[1].What != "vulnerabilities" || !strings.Contains(listed.Answer.Unchecked[1].Why, "/nowhere") {
		t.Errorf("with nothing in reach the dependencies answer %+v, want each named with what gopls said", listed)
	}
	if upgrade := owner.Call("code.upgrade", params{"folder": dir, "module": "golang.org/x/text", "version": "v0.3.9"}).Decode[acted](""); upgrade.Applied || upgrade.Answer.State != code.Unavailable || !strings.Contains(upgrade.Answer.Reason, "GOPROXY=off") {
		t.Errorf("with nothing in reach an upgrade answers %+v, want what gopls said", upgrade)
	}
	sameFiles(t, "after nothing could be reached", files(t, dir), before)
}
