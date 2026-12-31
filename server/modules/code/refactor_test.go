package code_test

import (
	"maps"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/gittest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/modules/code"
)

// goods is a Go module with something for gopls to extract, inline, move
// and change the parameters of, used from a second package and a test.
var goods = map[string]string{
	"go.mod": "module example.com/goods\n\ngo 1.24\n",
	"price.go": `package goods

import "fmt"

// Total returns the price in cents after a discount.
func Total(price, discount int, label string) string {
	total := price
	if discount > 0 {
		total = total - discount
	}
	if total < 0 {
		total = 0
	}
	return fmt.Sprintf("%d", total)
}

func Use() string { return Total(10000, 1000, "unused") }
`,
	"price_test.go": `package goods

import "testing"

func TestTotal(t *testing.T) {
	if got := Total(10000, 1000, ""); got != "9000" {
		t.Fatalf("got %s", got)
	}
}
`,
	"shapes.go": `package goods

import (
	"fmt"
	"math"
)

// Shape is implemented by Rect.
type Shape interface {
	Area() float64
	Perimeter() float64
}

type Rect struct{ W, H float64 }

func (r Rect) Area() float64 { return r.W * r.H }

func (r Rect) Perimeter() float64 {
	w := r.W
	h := r.H
	sum := w + h
	return sum + sum
}

// Circle has no methods.
type Circle struct{ R float64 }

func circleArea(c Circle) float64 {
	return math.Pi * c.R * c.R
}

// Describe says how large a shape is.
func Describe(s Shape) string {
	return fmt.Sprintf("%.1f", s.Area())
}

func seconds(hours int) int {
	return 60 * 60 * hours
}
`,
	"store/store.go": "package store\n\n// Keep holds values.\ntype Keep struct{ Items []string }\n",
	"cmd/app/main.go": `package main

import (
	"fmt"

	"example.com/goods"
)

func main() {
	fmt.Println(goods.Total(500, 50, "app"))
	fmt.Println(goods.Describe(goods.Rect{W: 2, H: 3}))
}
`,
}

func needsGopls(t *testing.T) {
	t.Helper()
	for _, needed := range []string{"gopls", "go"} {
		if _, err := exec.LookPath(needed); err != nil {
			t.Skipf("this machine has no %s", needed)
		}
	}
}

func TestGoplsExtractsInlinesMovesAndChangesParameters(t *testing.T) {
	t.Parallel()
	needsGopls(t)
	owner := nytetest.Trusting(t)
	leaves := "gopls moves a declaration without its doc comment, which stays in the file it leaves"
	for _, c := range []struct {
		name, method string
		with         params
		rows         []code.Change
		leaves       string
		// after is text a file has once the edit is applied.
		after map[string]string
	}{
		{
			name: "a function, named", method: "code.extract",
			with:  params{"path": "price.go", "line": 8, "column": 2, "end_line": 14, "end_column": 3, "name": "clamp"},
			rows:  []code.Change{{Path: "price.go", Edits: 2}},
			after: map[string]string{"price.go": "\ttotal = clamp(discount, total)\n\treturn fmt.Sprintf(\"%d\", total)\n}\n\nfunc clamp(discount int, total int) int {\n\tif discount > 0 {"},
		},
		{
			name: "a method, named", method: "code.extract",
			with:  params{"path": "shapes.go", "line": 19, "column": 2, "end_line": 21, "end_column": 14, "to": "method", "name": "sides"},
			rows:  []code.Change{{Path: "shapes.go", Edits: 2}},
			after: map[string]string{"shapes.go": "\tsum := r.sides()\n\treturn sum + sum\n}\n\nfunc (r Rect) sides() float64 {\n\tw := r.W\n"},
		},
		{
			name: "a variable for every occurrence, named", method: "code.extract",
			with:  params{"path": "shapes.go", "line": 29, "column": 19, "end_line": 29, "end_column": 22, "kind": "refactor.extract.variable-all", "name": "radius"},
			rows:  []code.Change{{Path: "shapes.go", Edits: 1}},
			after: map[string]string{"shapes.go": "\tradius := c.R\n\treturn math.Pi * radius * radius\n"},
		},
		{
			name: "a constant, named", method: "code.extract",
			with:  params{"path": "shapes.go", "line": 38, "column": 9, "end_line": 38, "end_column": 16, "to": "constant", "name": "perHour"},
			rows:  []code.Change{{Path: "shapes.go", Edits: 1}},
			after: map[string]string{"shapes.go": "\tconst perHour = 60 * 60\n\treturn perHour * hours\n"},
		},
		{
			name: "declarations to a new file", method: "code.extract",
			with: params{"path": "shapes.go", "line": 25, "column": 1, "end_line": 30, "end_column": 2, "to": "file"},
			rows: []code.Change{{Path: "circle.go", Edits: 1, Operation: "create"}, {Path: "shapes.go", Edits: 2}},
			after: map[string]string{
				"circle.go": "package goods\n\nimport (\n\t\"math\"\n)\n\n// Circle has no methods.\ntype Circle struct{ R float64 }\n\nfunc circleArea(c Circle) float64 {\n\treturn math.Pi * c.R * c.R\n}\n",
				"shapes.go": "import (\n\t\"fmt\"\n)\n",
			},
		},
		{
			name: "a call inlined", method: "code.inline",
			with:  params{"path": "price.go", "line": 17, "column": 28},
			rows:  []code.Change{{Path: "price.go", Edits: 1}},
			after: map[string]string{"price.go": "func Use() string {\n\ttotal := 10000\n\tif 1000 > 0 {\n\t\ttotal = total - 1000\n\t}\n\tif total < 0 {\n\t\ttotal = 0\n\t}\n\treturn fmt.Sprintf(\"%d\", total)\n}\n"},
		},
		{
			name: "a variable inlined", method: "code.inline",
			with:  params{"path": "shapes.go", "line": 22, "column": 9},
			rows:  []code.Change{{Path: "shapes.go", Edits: 1}},
			after: map[string]string{"shapes.go": "\tsum := w + h\n\treturn w + h + sum\n"},
		},
		{
			name: "a declaration moved to a file of another package", method: "code.move",
			with:   params{"symbol": "Describe", "to": "store/store.go"},
			rows:   []code.Change{{Path: "cmd/app/main.go", Edits: 2}, {Path: "shapes.go", Edits: 3}, {Path: "store/store.go", Edits: 2}},
			leaves: leaves,
			after: map[string]string{
				"cmd/app/main.go": "\tfmt.Println(store.Describe(goods.Rect{W: 2, H: 3}))\n",
				"store/store.go":  "package store\n\nimport \"fmt\"\n\n// Keep holds values.\ntype Keep struct{ Items []string }\ntype Shape interface {\n\tArea() float64\n\tPerimeter() float64\n}\n\nfunc Describe(s Shape) string {\n\treturn fmt.Sprintf(\"%.1f\", s.Area())\n}\n",
				"shapes.go":       "// Describe says how large a shape is.\n\nfunc seconds",
			},
		},
		{
			name: "a declaration moved to a new file", method: "code.move",
			with:   params{"symbol": "Describe", "to": "describe.go"},
			rows:   []code.Change{{Path: "describe.go", Edits: 1, Operation: "create"}, {Path: "shapes.go", Edits: 2}},
			leaves: leaves,
			after:  map[string]string{"describe.go": "package goods\n\nimport (\n\t\"fmt\"\n)\n\nfunc Describe(s Shape) string {\n\treturn fmt.Sprintf(\"%.1f\", s.Area())\n}\n"},
		},
		{
			name: "a parameter removed by name", method: "code.signature",
			with: params{"symbol": "Total", "remove": []string{"label"}},
			rows: []code.Change{{Path: "cmd/app/main.go", Edits: 1}, {Path: "price.go", Edits: 2}, {Path: "price_test.go", Edits: 1}},
			after: map[string]string{
				"price.go":        "func Total(price, discount int) string {",
				"price_test.go":   "Total(10000, 1000); got",
				"cmd/app/main.go": "goods.Total(500, 50))",
			},
		},
		{
			name: "parameters in another order", method: "code.signature",
			with: params{"symbol": "Total", "order": []string{"label", "1", "discount"}},
			rows: []code.Change{{Path: "cmd/app/main.go", Edits: 2}, {Path: "price.go", Edits: 4}, {Path: "price_test.go", Edits: 2}},
			after: map[string]string{
				"price.go":        "func Total(label string, price, discount int) string {",
				"cmd/app/main.go": "goods.Total(\"app\", 500, 50))",
			},
		},
		{
			name: "a parameter the function never uses", method: "code.signature",
			with:  params{"path": "price.go", "line": 6, "column": 33, "unused": true},
			rows:  []code.Change{{Path: "cmd/app/main.go", Edits: 1}, {Path: "price.go", Edits: 2}, {Path: "price_test.go", Edits: 1}},
			after: map[string]string{"price.go": "func Use() string { return Total(10000, 1000) }"},
		},
	} {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			dir := repository(t, goods)
			before := files(t, dir)
			c.with["folder"], c.with["plan"] = dir, true
			first := owner.Call(c.method, c.with)
			plan := first.Decode[acted]("")
			if plan.Applied || plan.ID == "" || plan.Leaves != c.leaves || !same(plan.Answer, code.Answer{State: code.Complete, Provider: "gopls", Checked: plan.Answer.Checked}) {
				t.Fatalf("the plan is %+v, want it complete, with an id", plan)
			}
			if again := owner.Call(c.method, c.with); string(first.JSON().Raw("")) != string(again.JSON().Raw("")) {
				t.Errorf("the same plan answered\n%s\nand then\n%s", first.JSON().Raw(""), again.JSON().Raw(""))
			}
			sameFiles(t, "after two plans", files(t, dir), before)

			delete(c.with, "plan")
			c.with["expect"] = plan.ID
			done := owner.Call(c.method, c.with).Decode[acted]("")
			if !done.Applied || done.ID != plan.ID || !slices.Equal(done.Changes, c.rows) {
				t.Errorf("the call answers %+v, want %+v applied, as planned", done, c.rows)
			}
			after := files(t, dir)
			for path, want := range c.after {
				if !strings.Contains(after[path], want) {
					t.Errorf("%s is\n%s\nwant in it\n%s", path, after[path], want)
				}
			}
			sameFiles(t, "the plan's diff, applied by git", planned(t, goods, renamed{Changes: plan.Changes}), after)
			// The provider is shown what was applied: the edit is no longer
			// the one planned.
			if next := owner.Call(c.method, c.with); next.Err() == nil && next.Decode[acted]("").Applied {
				t.Errorf("the same call applied again, though the text it was planned for is gone")
			}
			vet := exec.CommandContext(t.Context(), "go", "vet", "./...")
			vet.Dir = dir
			if out, err := vet.CombinedOutput(); err != nil {
				t.Errorf("go vet finds the result broken: %v\n%s", err, out)
			}
		})
	}
}

func TestGoplsMovesADeclarationAlikeWhateverItWorkedOutBefore(t *testing.T) {
	t.Parallel()
	needsGopls(t)
	owner := nytetest.Trusting(t)
	// Not shown the file, gopls takes what a declaration needs along when it
	// has not yet checked the package, and leaves it once it has. It is
	// shown the file, and then answers one way.
	fresh, checked := repository(t, goods), repository(t, goods)
	owner.Call("code.check", params{"folder": checked}).AssertOK()
	plans := map[string]acted{}
	for _, dir := range []string{fresh, checked} {
		plans[dir] = owner.Call("code.move", params{"folder": dir, "symbol": "Describe", "to": "describe.go", "plan": true}).Decode[acted]("")
	}
	if a, b := plans[fresh], plans[checked]; a.ID == "" || a.ID != b.ID || diffs(a) != diffs(b) || strings.Contains(diffs(a), "+type Shape interface") {
		t.Errorf("the move is planned as\n%s\nin a module gopls has not checked and as\n%s\nin one it has, want the same plan", diffs(a), diffs(b))
	}
}

func TestGoplsPlansWhatItsCommandLinePrints(t *testing.T) {
	t.Parallel()
	needsGopls(t)
	dir := repository(t, goods)
	owner := nytetest.Trusting(t)
	plan := owner.Call("code.extract", params{"folder": dir, "path": "price.go", "line": 8, "column": 2, "end_line": 14, "end_column": 3, "plan": true}).Decode[acted]("")

	// gopls prints the lines its edit replaces, also those it writes back
	// as they were, under the file's absolute path. Applied, it is the same
	// file.
	printed := exec.CommandContext(t.Context(), "gopls", "codeaction", "-kind=refactor.extract.function", "-exec", "-diff", "price.go:8:2-14:3")
	printed.Dir = dir
	out, err := printed.Output()
	if err != nil {
		t.Fatalf("gopls codeaction: %v", err)
	}
	_, hunks, _ := strings.Cut(string(out), "\n+++ ")
	_, hunks, _ = strings.Cut(hunks, "\n")
	theirs := repository(t, goods)
	apply := exec.CommandContext(t.Context(), "git", "apply", "-")
	apply.Dir, apply.Stdin = theirs, strings.NewReader("--- a/price.go\n+++ b/price.go\n"+hunks)
	if out, err := apply.CombinedOutput(); err != nil {
		t.Fatalf("git apply refused what gopls printed: %v\n%s", err, out)
	}
	sameFiles(t, "the plan, against what gopls codeaction -exec -diff prints", planned(t, goods, renamed{Changes: plan.Changes}), files(t, theirs))
	// Written again by git, what gopls printed is the plan's diff.
	again := gittest.At(t, theirs).Git("diff", "--no-color")
	_, theirHunks, _ := strings.Cut(string(again), "\n+++ b/price.go\n")
	_, ours, _ := strings.Cut(plan.Changes[0].Diff, "\n+++ b/price.go\n")
	if strip := func(diff string) string {
		// git names the function a hunk is in after its range.
		var lines []string
		for line := range strings.SplitSeq(diff, "\n") {
			if at := strings.Index(line, " @@"); strings.HasPrefix(line, "@@") && at > 0 {
				line = line[:at+3]
			}
			lines = append(lines, line)
		}
		return strings.Join(lines, "\n")
	}; strip(theirHunks) != strip(ours) {
		t.Errorf("git writes what gopls printed as\n%s\nand the plan's diff is\n%s", theirHunks, ours)
	}
}

func TestGoplsSaysWhatItNeedsWhatItOffersAndWhatItRefuses(t *testing.T) {
	t.Parallel()
	needsGopls(t)
	tree := map[string]string{"price_plan9.go": "package goods\n\nfunc onPlan9() string { return Total(1, 2, \"plan9\") }\n"}
	maps.Copy(tree, goods)
	dir := repository(t, tree)
	before := files(t, dir)
	owner := nytetest.Trusting(t)
	call := func(method string, with params) acted {
		t.Helper()
		with["folder"] = dir
		return owner.Call(method, with).Decode[acted]("")
	}

	status := owner.Call("code.status", params{"folder": dir, "path": "price.go"}).Decode[served]("")
	if len(status.Providers) != 1 || !offers(status.Providers[0], "actions", "extract", "inline", "move", "signature") || !slices.Equal(status.Providers[0].Lacks, []string{"relocate"}) {
		t.Errorf("the status is %+v, want gopls to offer every operation but relocate, as it says nothing of a move", status.Providers)
	}
	there := owner.Call("code.actions", params{"folder": dir, "path": "price.go", "line": 8, "column": 2, "end_line": 14, "end_column": 3}).Decode[offered]("")
	kinds := map[string][]code.Input{}
	for _, action := range there.Actions {
		kinds[action.Kind] = action.Inputs
	}
	if _, extracts := kinds["refactor.extract.function"]; !extracts || len(kinds["refactor.move.moveDeclaration"]) != 1 || kinds["refactor.move.moveDeclaration"][0].Name != "to" || kinds["refactor.move.moveDeclaration"][0].Kind != "file" || there.Answer.State != code.Complete {
		t.Errorf("the actions over the statements are %+v, want extract function, and move declaration asking for to, a file", there)
	}
	if _, tests := kinds["source.addTest"]; !tests {
		t.Errorf("the actions are %+v, want also the kind gopls offers and does not declare", there.Actions)
	}

	several := call("code.extract", params{"path": "shapes.go", "line": 29, "column": 19, "end_line": 29, "end_column": 22, "to": "variable"})
	if several.Answer.State != code.Unavailable || len(several.Actions) != 2 || several.Actions[1].Kind != "refactor.extract.variable-all" || several.Actions[1].Title != "Extract 2 occurrences of c.R" {
		t.Errorf("extracting what occurs twice answers %+v, want the two actions listed", several)
	}
	both := call("code.extract", params{"path": "shapes.go", "line": 19, "column": 2, "end_line": 21, "end_column": 14})
	if both.Answer.State != code.Unavailable || len(both.Actions) != 2 || both.Actions[0].Kind != "refactor.extract.function" || both.Actions[1].Kind != "refactor.extract.method" {
		t.Errorf("extracting statements of a method answers %+v, want a function and a method listed", both)
	}
	missing := call("code.move", params{"symbol": "Describe"})
	if missing.Answer.State != code.Unavailable || len(missing.Inputs) != 1 || missing.Inputs[0].Name != "to" || missing.Inputs[0].Kind != "file" || !missing.Inputs[0].Required || missing.Inputs[0].Error != "not given" {
		t.Errorf("a move with no destination answers %+v, want to asked for", missing)
	}
	if wrong := call("code.move", params{"symbol": "Describe", "to": "notes.txt"}); wrong.Answer.State != code.Unavailable || len(wrong.Inputs) != 1 || wrong.Inputs[0].Error != "destination file must be a go file" {
		t.Errorf("a move to a text file answers %+v, want what gopls said of the file", wrong)
	}
	for what, got := range map[string]acted{
		"gopls: could not resolve destination package":                                                    call("code.move", params{"symbol": "Describe", "to": "nowhere/describe.go"}),
		"gopls: cannot inline call to fmt.Sprintf because body refers to non-exported newPrinter":         call("code.inline", params{"path": "price.go", "line": 14, "column": 13}),
		"gopls offers no action of kind refactor.inline.call or refactor.inline.variable at price.go:6:6": call("code.inline", params{"symbol": "Total"}),
		"gopls: adding new parameters is currently unsupported":                                           call("code.signature", params{"symbol": "Total", "add": []string{"verbose bool"}}),
		"gopls answered an edit that changes nothing":                                                     call("code.signature", params{"symbol": "Total", "results": []string{"1", "err error"}}),
		"gopls names what this makes itself, and nothing says how to rename it; leave name out":           call("code.extract", params{"path": "shapes.go", "line": 25, "column": 1, "end_line": 30, "end_column": 2, "to": "file", "name": "round"}),
		"gopls: 2:25: expected ';', found '{' (and 1 more errors)":                                        call("code.extract", params{"path": "price.go", "line": 8, "column": 5, "end_line": 9, "end_column": 10, "to": "function"}),
		"gopls moves a type on its own only to otherpkg/destfile.go beside the type's file, whatever destination it is given, so it is not asked to; code.move moves a type as a declaration, with its methods": call("code.move", params{"symbol": "Rect", "to": "store/store.go", "kind": "refactor.move.moveType"}),
		"gopls says which parameters a function has where a call of it is written, and says none for seconds: give every parameter that stays in order, by number, and remove the others by number":             call("code.signature", params{"symbol": "seconds", "remove": []string{"hours"}}),
	} {
		if !unavailable(got, what) {
			t.Errorf("the answer is %+v, want it unavailable because %s", got, what)
		}
	}
	// Asked for what is there already, nothing is to change. gopls answers
	// the parameters with no change, and is not asked for the move.
	for what, got := range map[string]acted{
		"the parameters in the order they have": call("code.signature", params{"symbol": "Total", "order": []string{"price", "2", "label"}}),
		"a move to the file it is in":           call("code.move", params{"symbol": "Describe", "to": "./shapes.go"}),
	} {
		if got.Applied || len(got.Changes) != 0 || got.Leaves != "" || got.Answer.State == code.Unavailable || got.Answer.Checked != "nothing is to change" {
			t.Errorf("%s answers %+v, want nothing to change", what, got)
		}
	}
	if taken := call("code.extract", params{"path": "price.go", "line": 8, "column": 2, "end_line": 14, "end_column": 3, "name": "Total"}); taken.Applied || taken.Answer.State != code.Unavailable || !strings.Contains(taken.Answer.Reason, "renaming this func \"newFunction\" to \"Total\"") || !strings.Contains(taken.Answer.Reason, "conflicts with func in same block") {
		t.Errorf("extracting to a name that is taken answers %+v, want what gopls said of the name", taken)
	}
	if used := call("code.signature", params{"symbol": "Total", "remove": []string{"2"}}); used.Applied || used.Answer.State != code.Unavailable || !strings.HasSuffix(used.Answer.Reason, "price.go:9:5: undefined: discount") {
		t.Errorf("removing a parameter the function uses answers %+v, want what gopls said fails", used)
	}

	// A call gopls knows only from another view of the code is one its edit
	// leaves, which is said, and the edit is applied only when asked.
	left := []code.Unchecked{{What: "uses in price_plan9.go", Why: "gopls leaves them as they are", Files: []string{"price_plan9.go"}}}
	partial := call("code.signature", params{"symbol": "Total", "remove": []string{"label"}})
	if partial.Applied || partial.Answer.State != code.Partial || !slices.EqualFunc(partial.Answer.Unchecked, left, code.Unchecked.Same) || len(partial.Changes) != 3 {
		t.Errorf("removing a parameter of a function called for another system answers %+v, want it partial and not applied", partial)
	}
	sameFiles(t, "after all that was refused", files(t, dir), before)
	if forced := call("code.signature", params{"symbol": "Total", "remove": []string{"label"}, "partial": true}); !forced.Applied || forced.Answer.State != code.Partial {
		t.Errorf("the same call with partial answers %+v, want it applied", forced)
	}
	if after := files(t, dir); !strings.Contains(after["price.go"], "func Total(price, discount int) string {") || after["price_plan9.go"] != tree["price_plan9.go"] {
		t.Errorf("after the partial edit the files are %q", after)
	}
}

func TestGoplsExtractsInADocumentAndLeavesItUnsaved(t *testing.T) {
	t.Parallel()
	needsGopls(t)
	dir := repository(t, goods)
	owner := nytetest.Trusting(t)

	unsaved := strings.Replace(goods["price.go"], "func Use() string {", "func Used() string {", 1)
	document := owner.Watch("documents.open", params{"folder": dir, "path": "price.go"})
	owner.Call("documents.change", params{"folder": dir, "path": "price.go", "version": document.Next().Decode[int]("version"), "changes": []params{{"text": unsaved}}}).AssertOK()

	extract := params{"folder": dir, "path": "price.go", "line": 8, "column": 2, "end_line": 14, "end_column": 3, "name": "clamp", "plan": true}
	plan := owner.Call("code.extract", extract).Decode[acted]("")
	if !strings.Contains(diffs(plan), "\n func Used() string { return Total(10000, 1000, \"unused\") }\n") {
		t.Errorf("the plan is\n%s\nwant the diff of the unsaved text", diffs(plan))
	}
	// A plan with steps after the edit shows the provider other text for a
	// while. It then answers for the document again.
	if symbols := owner.Call("code.symbols", params{"folder": dir, "path": "price.go"}).Decode[listed](""); len(symbols.Symbols) != 2 || symbols.Symbols[1].Name != "Used" {
		t.Errorf("after a plan the provider outlines %+v, want the document as it is", symbols.Symbols)
	}
	delete(extract, "plan")
	extract["expect"] = plan.ID
	done := owner.Call("code.extract", extract).Decode[acted]("")
	held := owner.Call("documents.read", params{"folder": dir, "path": "price.go"}).Decode[struct {
		Text  string `json:"text"`
		Dirty bool   `json:"dirty"`
	}]("")
	if !done.Applied || !held.Dirty || !strings.Contains(held.Text, "func clamp(discount int, total int) int {") || !strings.Contains(held.Text, "func Used()") {
		t.Errorf("the extract answers %+v and the document holds\n%s\n(dirty %v), want it changed in place and unsaved", done, held.Text, held.Dirty)
	}
	if text, err := os.ReadFile(filepath.Join(dir, "price.go")); err != nil || string(text) != goods["price.go"] {
		t.Errorf("the file is\n%s\n(%v), want it as it was", text, err)
	}
	if symbols := owner.Call("code.symbols", params{"folder": dir, "path": "price.go"}).Decode[listed](""); len(symbols.Symbols) != 3 || symbols.Symbols[1].Name != "clamp" {
		t.Errorf("after the edit the provider outlines %+v, want the function it extracted among them", symbols.Symbols)
	}
}

func TestSignatureInfersParameterLabelsAfterMultibytePrefix(t *testing.T) {
	t.Parallel()
	needsGopls(t)
	dir := repository(t, map[string]string{
		"go.mod": "module example.com/mb\n\ngo 1.24\n",
		"p/p.go": "package p\n\nfunc F(first, second int) int { return first }\n",
		"use.go": "package mb\n\nimport 界 \"example.com/mb/p\"\n\nfunc useCJK() int { return 界.F(1, 2) }\n",
	})
	owner := nytetest.Trusting(t)

	cjk := owner.Call("code.signature", params{"folder": dir, "symbol": "p/p.go:F", "remove": []string{"second"}, "plan": true}).Decode[acted]("")
	if cjk.Answer.State != code.Complete || !strings.Contains(diffs(cjk), "+func F(first int) int") {
		t.Fatalf("signature after CJK answered %+v, want complete removing parameter second", cjk)
	}
}
