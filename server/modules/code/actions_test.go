package code_test

import (
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/lsptest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/modules/code"
)

type (
	acted struct {
		Changes []code.Change `json:"changes"`
		Applied bool          `json:"applied"`
		ID      string        `json:"id"`
		Actions []code.Action `json:"actions"`
		Inputs  []code.Input  `json:"inputs"`
		Leaves  string        `json:"leaves"`
		// Unchanged is counted by the methods that take several files.
		Unchanged int         `json:"unchanged"`
		Answer    code.Answer `json:"answer"`
	}
	offered struct {
		Actions []code.Action `json:"actions"`
		Answer  code.Answer   `json:"answer"`
	}
)

// shop is a module the fake server offers to change: a function with lines
// to extract and calls to inline, a name used twice, and classes of one name
// in two folders.
var shop = map[string]string{
	"go.mod":       "module example.com/fake\n",
	"lib/price.go": "def total\nuse total\nuse total\ncall total\ncall stubborn\ndef stubborn\ndef disabled\nclass Rect\n",
	"lib/notes.go": "def note\n",
	"lib/shape.go": "class Shape\nclass Solid\n",
	"app/shape.go": "class Shape\n",
	"app/main.go":  "import ../lib/price.go\ncall total\n",
}

// unavailable is what an operation that changes nothing answers.
func unavailable(got acted, reason string) bool {
	return !got.Applied && len(got.Changes) == 0 && got.ID == "" && same(got.Answer, code.Answer{State: code.Unavailable, Provider: "gopls", Reason: reason})
}

// asks says an answer asks for one input, as wanted.
func asks(got acted, want code.Input) bool {
	if len(got.Inputs) != 1 {
		return false
	}
	in := got.Inputs[0]
	return in.Name == want.Name && in.Description == want.Description && in.Kind == want.Kind && in.Required == want.Required && in.Default == want.Default && in.Error == want.Error && slices.Equal(in.Options, want.Options)
}

func diffs(got acted) string {
	var all strings.Builder
	for _, change := range got.Changes {
		all.WriteString(change.Diff)
	}
	return all.String()
}

func TestAnActionIsListedWithWhatItAsksAndTakenByItsKind(t *testing.T) {
	t.Parallel()
	dir := repository(t, shop)
	lsptest.Install(t, dir, "gopls", "NYTE_TEST_LOADS=1", "NYTE_TEST_ACTS=1")
	owner := nytetest.New(t).Owner()
	call := func(method string, with params) acted {
		t.Helper()
		with["folder"] = dir
		return owner.Call(method, with).Decode[acted]("")
	}
	before := files(t, dir)
	needs := "gopls needs 1 input that the call does not give, or gives as it does not take it; inputs says which"

	// What is offered at a place is listed with what each asks.
	there := owner.Call("code.actions", params{"folder": dir, "path": "lib/price.go", "line": 8, "column": 7}).Decode[offered]("")
	if len(there.Actions) != 1 || there.Actions[0].Kind != "refactor.rewrite.implementInterface" || len(there.Actions[0].Inputs) != 1 || there.Actions[0].Inputs[0].Name != "interface" || there.Actions[0].Inputs[0].Default != "error" || !same(there.Answer, code.Answer{State: code.Complete, Provider: "gopls", Checked: "1 action"}) {
		t.Errorf("the actions at a class are %+v, want the one, with the interface it asks for", there)
	}
	if moves := owner.Call("code.actions", params{"folder": dir, "path": "lib/notes.go", "line": 1, "column": 5}).Decode[offered](""); len(moves.Actions) != 2 || moves.Actions[1].Kind != "source.addTest" || !asks(acted{Inputs: moves.Actions[0].Inputs}, code.Input{Name: "to", Description: "destination file uri for the moved declaration", Kind: "file", Required: true}) {
		t.Errorf("the actions at a declaration are %+v, want the move, asking for to as the operation that has its kind names it", moves)
	}
	if narrowed := owner.Call("code.actions", params{"folder": dir, "path": "lib/price.go", "line": 2, "column": 5, "kinds": []string{"refactor.inline"}}).Decode[offered](""); len(narrowed.Actions) != 0 || narrowed.Answer.State != code.Complete {
		t.Errorf("the inline actions at a use are %+v, want none", narrowed)
	}
	owner.Call("code.actions", params{"folder": dir, "path": "lib/price.go", "line": 99, "column": 1}).AssertCode(api.CodeBadRequest)
	owner.Call("code.act", params{"folder": dir, "path": "lib/price.go", "line": 1, "column": 1}).AssertCode(api.CodeBadRequest)

	// An action the provider resolves to its edit is followed by what the
	// row says follows its kind: the line the provider left spaces after is
	// formatted. One it resolves to a command that fails is its no.
	inline := call("code.act", params{"path": "lib/price.go", "line": 4, "column": 6, "kind": "refactor.inline", "plan": true})
	if want := "@@ -1,7 +1,7 @@\n def total\n use total\n use total\n-call total\n+use total\n call stubborn\n"; !strings.Contains(diffs(inline), want) || inline.Answer.State != code.Complete {
		t.Errorf("inlining a call plans %+v, want the line the provider wrote without the spaces it left:\n%s", inline, want)
	}
	if stubborn := call("code.act", params{"path": "lib/price.go", "line": 5, "column": 6, "kind": "refactor.inline.call"}); !unavailable(stubborn, "gopls: cannot inline call to stubborn because its body is not at hand") {
		t.Errorf("a call the provider can't inline answers %+v, want it unavailable in its words", stubborn)
	}
	if none := call("code.act", params{"path": "lib/price.go", "line": 4, "column": 6, "kind": "refactor.extract"}); !unavailable(none, "gopls offers no action of kind refactor.extract at lib/price.go:4:6") {
		t.Errorf("a kind nothing is offered of answers %+v", none)
	}
	if spare := call("code.act", params{"path": "lib/price.go", "line": 4, "column": 6, "kind": "refactor.inline", "inputs": params{"to": "lib/notes.go"}}); !unavailable(spare, needs) || !asks(spare, code.Input{Name: "to", Error: "gopls asks for no such thing here"}) {
		t.Errorf("an input the provider did not ask for answers %+v, want it named and nothing done", spare)
	}

	// A name the provider looks up may be given short when one thing has it.
	implement := params{"path": "lib/price.go", "line": 8, "column": 7, "kind": "refactor.rewrite.implementInterface", "plan": true}
	implement["inputs"] = params{"interface": "Solid"}
	if one := call("code.act", implement); !strings.Contains(diffs(one), "+is lib.Solid\n") {
		t.Errorf("implementing Solid plans %+v, want the one name that ends in it taken", one)
	}
	implement["inputs"] = params{"interface": "Shape"}
	two := call("code.act", implement)
	if !unavailable(two, needs) || len(two.Inputs) != 1 || two.Inputs[0].Error != "Shape names 2 things; give one in full" || !slices.Equal(two.Inputs[0].Options, []string{"app.Shape", "lib.Shape"}) {
		t.Errorf("implementing Shape, which two folders have, answers %+v, want both listed and none taken", two)
	}
	implement["inputs"] = params{"interface": "Nothing"}
	if no := call("code.act", implement); !unavailable(no, needs) || len(no.Inputs) != 1 || no.Inputs[0].Error != "invalid type name \"Nothing\"" {
		t.Errorf("implementing what nothing is named answers %+v, want what the provider said of the name", no)
	}

	sameFiles(t, "after what was planned and refused", files(t, dir), before)

	// The edit a command sends is collected, planned and applied once.
	move := params{"path": "lib/notes.go", "line": 1, "column": 5, "kind": "refactor.move", "inputs": params{"to": "lib/made.go"}, "plan": true}
	plan := call("code.act", move)
	if len(plan.Changes) != 2 || plan.Changes[0].Operation != "create" || plan.Leaves == "" {
		t.Errorf("the plan to move a declaration is %+v, want a file made and what the provider leaves said", plan)
	}
	sameFiles(t, "after a plan that makes a file", files(t, dir), before)
	delete(move, "plan")
	move["expect"] = plan.ID
	if moved := call("code.act", move); !moved.Applied || files(t, dir)["lib/made.go"] != "def note\n" {
		t.Errorf("the move answers %+v and leaves %q", moved, files(t, dir))
	}

	// An edit the server sends for a command the editor runs is applied as
	// it comes.
	owner.Call("language.request", params{"folder": dir, "path": "lib/price.go", "method": "workspace/executeCommand", "params": params{
		"command":     "gopls.move_declaration",
		"arguments":   []params{{"Location": params{"uri": "file://" + filepath.Join(dir, "lib", "price.go"), "range": params{"start": params{"line": 5, "character": 0}, "end": params{"line": 5, "character": 0}}}}},
		"formAnswers": []params{{"id": "file", "value": "file://" + filepath.Join(dir, "lib", "edited.go")}},
	}}).AssertOK()
	if after := files(t, dir); after["lib/edited.go"] != "def stubborn  \n" || strings.Contains(after["lib/price.go"], "def stubborn\n") {
		t.Errorf("after the editor ran the command the files are %q, want its edit applied as the server sent it", after)
	}
}
