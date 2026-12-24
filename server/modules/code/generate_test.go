package code_test

import (
	"slices"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/lsptest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/modules/code"
)

func TestAnInterfaceIsImplementedAsTheProviderOffersIt(t *testing.T) {
	t.Parallel()
	dir := repository(t, stock)
	lsptest.Install(t, dir, "gopls", "NYTE_TEST_LOADS=1", "NYTE_TEST_ACTS=1")
	owner := nytetest.New(t).Owner()
	call := func(method string, with params) acted {
		t.Helper()
		with["folder"] = dir
		return owner.Call(method, with).Decode[acted]("")
	}
	before := files(t, dir)
	needs := "gopls needs 1 input that the call does not give, or gives as it does not take it; inputs says which"

	// The provider asks which interface, and takes a short name for the
	// one thing that has it.
	if missing := call("code.implement", params{"symbol": "lib/types.go:Circle"}); !unavailable(missing, needs) || !asks(missing, code.Input{Name: "interface", Description: "fully qualified interface identifier", Kind: "lazyEnum", Required: true, Default: "error", Error: "not given"}) {
		t.Errorf("implementing with no interface answers %+v, want the interface asked for", missing)
	}
	short := call("code.implement", params{"symbol": "lib/types.go:Circle", "interface": "Shape", "plan": true})
	if want := "@@ -1,3 +1,4 @@\n class Circle\n+is lib.Shape\n class Pair\n"; !strings.Contains(diffs(short), want) || short.Answer.State != code.Complete {
		t.Errorf("implementing Shape plans %+v, want the one interface that ends in the name:\n%s", short, want)
	}
	// What it asks for again and again is answered from a list, in order.
	if none := call("code.implement", params{"symbol": "lib/types.go:Circle", "interface": "lib.Pair"}); !unavailable(none, needs) || !asks(none, code.Input{Name: "type_arguments", Description: "type argument for the generic interface", Kind: "lazyEnum", Required: true, Error: "not given"}) {
		t.Errorf("implementing a generic interface with no types answers %+v, want the types asked for", none)
	}
	if one := call("code.implement", params{"symbol": "lib/types.go:Circle", "interface": "lib.Pair", "type_arguments": []string{"a"}}); !unavailable(one, needs) || len(one.Inputs) != 1 || one.Inputs[0].Name != "type_arguments" {
		t.Errorf("implementing an interface of two types with one answers %+v, want the second asked for", one)
	}
	pair := call("code.implement", params{"symbol": "lib/types.go:Circle", "interface": "lib.Pair", "type_arguments": []string{"a", "b"}, "plan": true})
	if !strings.Contains(diffs(pair), "+is lib.Pair[a,b]\n") {
		t.Errorf("implementing an interface of two types plans %+v, want both written in order", pair)
	}
	if spare := call("code.implement", params{"symbol": "lib/types.go:Circle", "interface": "lib.Shape", "type_arguments": []string{"a"}}); !unavailable(spare, needs) || !asks(spare, code.Input{Name: "type_arguments", Error: "gopls asks for no such thing here"}) {
		t.Errorf("types given for an interface that takes none answer %+v, want them named and nothing done", spare)
	}

	// What the row maps is generated, with what follows it and what the
	// provider is known to leave.
	test := call("code.generate", params{"symbol": "lib/other.go:other", "what": "test", "plan": true})
	if want := "@@ -1,1 +1,2 @@\n def other\n+def Testother\n"; !strings.Contains(diffs(test), want) || test.Leaves != "gopls writes the test whether or not one of its name is there, and two of one name do not build" {
		t.Errorf("generating a test plans %+v, want the test, formatted, and what gopls leaves said:\n%s", test, want)
	}
	if other := call("code.generate", params{"symbol": "lib/other.go:other", "what": "docs"}); !unavailable(other, "gopls generates fill, test, and not docs") {
		t.Errorf("generating what the provider has no kind for answers %+v", other)
	}
	owner.Call("code.generate", params{"folder": dir, "symbol": "lib/other.go:other"}).AssertCode(api.CodeBadRequest)
	sameFiles(t, "after plans and what was refused", files(t, dir), before)
}

func TestAnInterfaceIsImplementedByTheFixForTheFindingThatSaysItIsNot(t *testing.T) {
	t.Parallel()
	dir := repository(t, map[string]string{
		"package.json":  "{}\n",
		"lib/shape.ts":  "class Circle\n  def area\n  lacks Shape\nclass Square\n  def area\n",
		"lib/shapes.ts": "class Shape\n",
	})
	lsptest.Install(t, dir, "typescript-language-server", "NYTE_TEST_ACTS=1")
	owner := nytetest.New(t).Owner()
	call := func(method string, with params) acted {
		t.Helper()
		with["folder"] = dir
		return owner.Call(method, with).Decode[acted]("")
	}
	indents := "the TypeScript server indents the lines it adds by 4 spaces, whatever the file is indented by"

	plan := call("code.implement", params{"symbol": "lib/shape.ts:Circle", "plan": true})
	if want := "@@ -1,5 +1,5 @@\n class Circle\n   def area\n-  lacks Shape\n+    is Shape\n class Square\n"; !strings.Contains(diffs(plan), want) || plan.Leaves != indents || !same(plan.Answer, code.Answer{State: code.Complete, Provider: "typescript"}) {
		t.Errorf("implementing at a class that lacks a member plans %+v, want the fix for that finding:\n%s", plan, want)
	}
	// The same fix is the finding's own.
	if fix := call("code.fix", params{"path": "lib/shape.ts", "line": 1, "column": 7, "plan": true}); fix.ID != plan.ID {
		t.Errorf("the fix for the finding plans %+v, want the edit %s", fix, plan.ID)
	}
	if given := call("code.implement", params{"symbol": "lib/shape.ts:Circle", "interface": "Shape"}); given.Applied || given.Answer.State != code.Unavailable || !asks(given, code.Input{Name: "interface", Error: "typescript asks for no such thing here"}) {
		t.Errorf("an interface given to a provider that asks for none answers %+v", given)
	}
	why := "typescript finds nothing with the code 2420 at lib/shape.ts:4:7, and implements an interface only as the fix for that; code.check lists what it finds"
	if whole := call("code.implement", params{"symbol": "lib/shape.ts:Square"}); whole.Applied || !same(whole.Answer, code.Answer{State: code.Unavailable, Provider: "typescript", Reason: why}) {
		t.Errorf("implementing at a class with no such finding answers %+v, want %s", whole, why)
	}
	done := call("code.implement", params{"symbol": "lib/shape.ts:Circle", "expect": plan.ID})
	if after := files(t, dir); !done.Applied || !slices.Equal(done.Changes, []code.Change{{Path: "lib/shape.ts", Edits: 1}}) || after["lib/shape.ts"] != "class Circle\n  def area\n    is Shape\nclass Square\n  def area\n" {
		t.Errorf("implementing answers %+v and leaves %q", done, after["lib/shape.ts"])
	}
}
