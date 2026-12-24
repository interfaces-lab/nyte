package debug_test

import (
	"maps"
	"os/exec"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/modules/code"
	"github.com/interfaces-lab/nyte/server/modules/debug"
)

// shop is a Go module whose tests call into price.go: one passes, one
// panics, and one starts a child and waits for nothing.
var shop = map[string]string{
	"go.mod": "module example.com/shop\n\ngo 1.24\n",
	"price.go": `package shop

import (
	"fmt"
	"os"
)

type Item struct {
	Name  string
	Cents int
}

var pid, parent = os.Getpid(), os.Getppid()

// Total is the price of items, with a discount on all but the first.
func Total(items []Item, discount int) int {
	sum := 0
	for i, item := range items {
		line := item.Cents
		if i > 0 {
			line -= line * discount / 100
		}
		sum += line
	}
	fmt.Println("total", sum)
	return sum
}

func Must(n int) int {
	if n < 0 {
		panic(fmt.Sprintf("negative total %d", n))
	}
	return n
}
`,
	"price_test.go": `package shop

import (
	"os/exec"
	"testing"
)

func TestTotal(t *testing.T) {
	items := []Item{{"tea", 450}, {"cup", 1200}, {"spoon", 300}}
	if got := Total(items, 10); got != 1800 {
		t.Errorf("Total = %d, want 1800", got)
	}
}

func TestMust(t *testing.T) {
	Must(-5)
}

func TestChild(t *testing.T) {
	child := exec.Command("sleep", "600")
	if err := child.Start(); err != nil {
		t.Fatal(err)
	}
	Total([]Item{{"child", child.Process.Pid}}, 0)
}
`,
	"cmd/shop/main.go": `package main

import (
	"fmt"
	"os"
)

func main() {
	fmt.Println("args", os.Args[1:])
	os.Exit(len(os.Args) - 1)
}
`,
}

func dlv(t *testing.T) {
	t.Helper()
	if _, err := exec.LookPath("dlv"); err != nil {
		t.Skip("this machine has no dlv")
	}
	if _, err := exec.LookPath("go"); err != nil {
		t.Skip("this machine has no go")
	}
}

func value(t *testing.T, values []debug.Value, expression string) string {
	t.Helper()
	i := slices.IndexFunc(values, func(v debug.Value) bool { return v.Expression == expression })
	if i < 0 || values[i].Error != "" {
		t.Fatalf("%s is not among the values %+v", expression, values)
	}
	return values[i].Value
}

func TestDlvStopsInATestsCalleeAndAnswersInOneCallThenIsGoneWithTheTest(t *testing.T) {
	t.Parallel()
	dlv(t)
	dir := tree(t, shop)
	owner := nytetest.New(t).Owner()

	got := owner.Call("debug.launch", params{
		"folder": dir, "kind": "test", "path": ".", "run": "^TestTotal$",
		"breakpoints": []params{{"path": "price.go", "line": 23}},
		"evaluate":    []string{"item.Name", "len(items) * 2", "pid", "parent", "nothing"},
	}).Decode[outcome]("")

	at := got.Session.Stop
	if at == nil {
		t.Fatalf("the call answered %+v with the session %+v, want a stop", got.Answer, got.Session)
	}
	differ(t, "the place", place(at), "price.go:23 in shop.Total on breakpoint")
	differ(t, "its text", at.Text, "sum += line")
	differ(t, "the frames in the folder", at.Frames[:2], []debug.Frame{{Index: 0, Function: "shop.Total", Path: "price.go", Line: 23}, {Index: 1, Function: "shop.TestTotal", Path: "price_test.go", Line: 10}})
	names := []string{}
	for _, v := range at.Locals {
		names = append(names, v.Name+" "+v.Type)
	}
	differ(t, "the locals", names, []string{"items []example.com/shop.Item", "discount int", "sum int", "item example.com/shop.Item", "i int", "line int"})
	differ(t, "a struct", local(t, at, "item"), `example.com/shop.Item {Name: "tea", Cents: 450}`)
	differ(t, "what was evaluated", []string{value(t, got.Values, "item.Name"), value(t, got.Values, "len(items) * 2")}, []string{`"tea"`, "6"})
	differ(t, "what is not in the answer", unchecked(got.Answer), []string{"nothing (not evaluated: Unable to evaluate expression: could not find symbol value for nothing)"})
	if got.Session.Status != debug.Ended || got.Session.End.Why != debug.Asked {
		t.Errorf("the session is %+v, want it ended as asked", got.Session)
	}
	// The test, and what started it for dlv, are gone with the call.
	gone(t, value(t, got.Values, "pid"), value(t, got.Values, "parent"))
	differ(t, "the sessions left", sessions(t, owner, nil), []string{})
}

func TestDlvStopsWhereAConditionHoldsAtAHitAndAtAPanicAndSaysWhatNeverStoppedIt(t *testing.T) {
	t.Parallel()
	dlv(t)
	dir := tree(t, shop)
	owner := nytetest.New(t).Owner()
	launch := func(run string, evaluate []string, at ...params) outcome {
		t.Helper()
		return owner.Call("debug.launch", params{"folder": dir, "kind": "test", "path": "price_test.go", "run": run, "breakpoints": at, "evaluate": evaluate}).Decode[outcome]("")
	}

	when := launch("^TestTotal$", []string{"i", "sum"}, params{"path": "price.go", "line": 23, "condition": "i == 2"})
	differ(t, "where the condition holds", []string{place(when.Session.Stop), value(t, when.Values, "i"), value(t, when.Values, "sum")}, []string{"price.go:23 in shop.Total on breakpoint", "2", "1530"})
	hit := launch("^TestTotal$", []string{"i"}, params{"path": "price.go", "line": 23, "hits": 2})
	differ(t, "the second hit", []string{place(hit.Session.Stop), value(t, hit.Values, "i")}, []string{"price.go:23 in shop.Total on breakpoint", "1"})

	never := launch("^TestTotal$", nil, params{"path": "price.go", "line": 33})
	if s := never.Session; s.Stop != nil || s.End == nil || s.End.Why != debug.Exited || s.End.Code == nil || *s.End.Code != 0 || never.Answer.State != code.Complete {
		t.Errorf("a breakpoint the test never gets to left the session at %s, ended %+v, with the answer %+v; want the test run to its end with 0", place(s.Stop), s.End, never.Answer)
	}
	differ(t, "what the test printed", never.Session.Output, "total 1800\nPASS\n")

	comment := launch("^TestTotal$", nil, params{"path": "price.go", "line": 15})
	if comment.Answer.State != code.Unavailable || !strings.HasPrefix(comment.Answer.Reason, "price.go:15 did not bind (could not find statement at ") || !strings.HasSuffix(comment.Answer.Reason, "; the program was not run") {
		t.Errorf("a breakpoint on a comment is answered %+v, want unavailable with dlv's words", comment.Answer)
	}
	wrong := launch("^TestTotal$", nil, params{"path": "price.go", "line": 23, "condition": "i === 2"})
	differ(t, "a condition dlv can't read", wrong.Answer.Reason, "price.go:23 did not bind (1:5: expected operand, found '='); the program was not run")

	panicked := launch("^TestMust$", []string{"n"})
	differ(t, "where the panic is", place(panicked.Session.Stop), "price.go:31 in shop.Must on exception")
	differ(t, "what it says", panicked.Session.Stop.Message, `panic: "negative total -5"`)
	differ(t, "the argument there", value(t, panicked.Values, "n"), "-5")
	if above := panicked.Session.Stop.Above; above == 0 {
		t.Error("the place of the panic has no frame above it, and the runtime's are")
	}
}

func TestDlvLogpointsListEveryHitOfAWholeRun(t *testing.T) {
	t.Parallel()
	dlv(t)
	dir := tree(t, shop)
	owner := nytetest.New(t).Owner()

	got := owner.Call("debug.launch", params{"folder": dir, "kind": "test", "path": ".", "run": "^TestTotal$", "breakpoints": []params{
		{"path": "price.go", "line": 23, "log": "i={i} line={line} name={item.Name}"},
	}}).Decode[outcome]("")

	differ(t, "the hits", got.Session.Logged, []debug.Hit{
		{Path: "price.go", Line: 23, Text: `i=0 line=450 name="tea"`},
		{Path: "price.go", Line: 23, Text: `i=1 line=1080 name="cup"`},
		{Path: "price.go", Line: 23, Text: `i=2 line=270 name="spoon"`},
	})
	differ(t, "the test's own output", got.Session.Output, "total 1800\nPASS\n")
	if s := got.Session; s.End == nil || s.End.Why != debug.Exited || *s.End.Code != 0 || got.Answer.State != code.Complete {
		t.Errorf("the session ended %+v with the answer %+v, want the test run to its end, complete", s.End, got.Answer)
	}
}

func TestADlvSessionIsSteppedAskedAndStoppedAndTakesTheTestsChildWithIt(t *testing.T) {
	t.Parallel()
	dlv(t)
	dir := tree(t, shop)
	owner := nytetest.New(t).Owner()
	call := func(method string, with params) outcome {
		t.Helper()
		return owner.Call(method, with).Decode[outcome]("")
	}

	first := call("debug.launch", params{"folder": dir, "kind": "test", "path": ".", "run": "^TestTotal$", "keep": true, "breakpoints": []params{{"path": "price_test.go", "line": 10}}})
	id := first.Session.ID
	differ(t, "the first stop", place(first.Session.Stop), "price_test.go:10 in shop.TestTotal on breakpoint")
	differ(t, "the sessions there are", sessions(t, owner, nil), []string{id})

	differ(t, "after stepping in", place(call("debug.step_in", params{"session": id}).Session.Stop), "price.go:16 in shop.Total on step")
	stepped := call("debug.next", params{"session": id, "count": 3, "evaluate": []string{"discount"}})
	differ(t, "after three lines", place(stepped.Session.Stop), "price.go:19 in shop.Total on step")
	differ(t, "the argument there", value(t, stepped.Values, "discount"), "10")

	stack := owner.Call("debug.stack", params{"session": id}).Decode[[]debug.Frame]("frames")
	differ(t, "the top of the stack", stack[:2], []debug.Frame{{Index: 0, Function: "shop.Total", Path: "price.go", Line: 19}, {Index: 1, Function: "shop.TestTotal", Path: "price_test.go", Line: 10}})
	one := 1
	caller := owner.Call("debug.variables", params{"session": id, "frame": one}).Decode[[]debug.Variable]("variables")
	if at := slices.IndexFunc(caller, func(v debug.Variable) bool { return v.Name == "items" }); at < 0 || caller[at].Ref == 0 {
		t.Fatalf("the caller's variables are %+v, want items with what is inside it", caller)
	} else {
		inside := owner.Call("debug.variables", params{"session": id, "ref": caller[at].Ref}).Decode[[]debug.Variable]("variables")
		if len(inside) != 3 || inside[1].Value != `example.com/shop.Item {Name: "cup", Cents: 1200}` {
			t.Errorf("inside items is %+v, want its three items", inside)
		}
	}
	differ(t, "a value in the caller's frame", value(t, call("debug.evaluate", params{"session": id, "expressions": []string{"len(items)"}, "frame": one}).Values, "len(items)"), "3")

	out := call("debug.step_out", params{"session": id})
	differ(t, "after stepping out", place(out.Session.Stop), "price_test.go:10 in shop.TestTotal on step")
	differ(t, "what the test printed on the way", out.Session.Output, "total 1800\n")
	end := call("debug.continue", params{"session": id})
	if s := end.Session; s.Status != debug.Ended || s.End.Why != debug.Exited || *s.End.Code != 0 || s.Output != "PASS\n" {
		t.Errorf("continuing left the session %+v, want the test run to its end", s)
	}
	owner.Call("debug.stack", params{"session": id}).AssertCode(api.CodeEnded)

	// A test that started a child is stopped where it is: the child goes too.
	second := call("debug.launch", params{"folder": dir, "kind": "test", "path": ".", "run": "^TestChild$", "keep": true, "breakpoints": []params{{"path": "price.go", "line": 23}}, "evaluate": []string{"pid", "parent", "item.Cents"}})
	pids := []string{value(t, second.Values, "pid"), value(t, second.Values, "parent"), value(t, second.Values, "item.Cents")}
	for _, pid := range pids {
		if out, err := exec.CommandContext(t.Context(), "ps", "-o", "pid=", "-p", pid).Output(); err != nil || strings.TrimSpace(string(out)) != pid {
			t.Fatalf("process %s is not there while the session is (%s, %v)", pid, out, err)
		}
	}
	stopped := call("debug.stop", params{"session": second.Session.ID})
	if s := stopped.Session; s.Status != debug.Ended || s.End.Why != debug.StoppedByOwner || place(s.Stop) != "price.go:23 in shop.Total on breakpoint" {
		t.Errorf("debug.stop answered %+v, want the session ended where it was", s)
	}
	gone(t, pids...)
	differ(t, "the sessions left", sessions(t, owner, nil), []string{})
}

func TestDlvRunsAMainPackageAndSaysWhatDoesNotBuildInTheCompilersWords(t *testing.T) {
	t.Parallel()
	dlv(t)
	files := map[string]string{"tagged.go": "//go:build special\n\npackage shop\n\nvar Special = true\n", "tagged_test.go": "package shop\n\nimport \"testing\"\n\nfunc TestSpecial(t *testing.T) {\n\tif !Special {\n\t\tt.Fatal()\n\t}\n}\n"}
	maps.Copy(files, shop)
	files[".nyte/code.json"] = `{"version": 1, "adapters": {"dlv": {"launch": {"buildFlags": ["-tags=special"]}}}}`
	dir := tree(t, files)
	owner := nytetest.New(t).Owner()

	ran := owner.Call("debug.launch", params{"folder": dir, "kind": "program", "path": "cmd/shop/main.go", "args": []string{"a", "b"}}).Decode[outcome]("")
	if s := ran.Session; s.End == nil || s.End.Why != debug.Exited || s.End.Code == nil || *s.End.Code != 2 || s.Output != "args [a b]\n" || s.Target != "cmd/shop" {
		t.Errorf("the program left the session %+v, ended %+v; want its package run with its arguments to its exit code 2", s, s.End)
	}

	// The tests build only with a tag, which the folder declares.
	untrusted := owner.Call("debug.launch", params{"folder": dir, "kind": "test", "path": ".", "run": "^TestSpecial$", "breakpoints": []params{{"path": "tagged_test.go", "line": 6}}}).Decode[outcome]("")
	if untrusted.Answer.State != code.Unavailable || !strings.HasPrefix(untrusted.Answer.Reason, "dlv refused launch: Failed to launch: Build error") || !strings.Contains(untrusted.Session.Output, "undefined: Special") {
		t.Errorf("tests that don't build are answered %+v with the output %q; want unavailable, with the compiler's words", untrusted.Answer, untrusted.Session.Output)
	}
	differ(t, "what is said of the declaration", untrusted.Answer.Declared, ".nyte/code.json declares how dlv starts, not used: the folder is not trusted")

	owner.Call("workspace.trust", params{"folder": dir, "trusted": true}).AssertOK()
	trusted := owner.Call("debug.launch", params{"folder": dir, "kind": "test", "path": ".", "run": "^TestSpecial$", "breakpoints": []params{{"path": "tagged_test.go", "line": 6}}, "evaluate": []string{"Special"}}).Decode[outcome]("")
	differ(t, "the stop with the tag the folder declares", place(trusted.Session.Stop), "tagged_test.go:6 in shop.TestSpecial on breakpoint")
	if _, err := strconv.ParseBool(value(t, trusted.Values, "Special")); err != nil || trusted.Answer.State != code.Complete {
		t.Errorf("the answer is %+v with the values %+v, want complete", trusted.Answer, trusted.Values)
	}
}

func TestDlvListsTheGoroutinesOfAStoppedTestAndItsOutputComesInPieces(t *testing.T) {
	t.Parallel()
	dlv(t)
	files := map[string]string{"wait_test.go": `package shop

import (
	"fmt"
	"os"
	"testing"
	"time"
)

func waits(held chan int) int { return <-held }

func TestWaits(t *testing.T) {
	held, summed := make(chan int), make(chan int)
	go func() { summed <- waits(held) }()
	time.Sleep(time.Millisecond)
	fmt.Println("first")
	held <- Total([]Item{{"tea", 450}}, 0)
	fmt.Println("last", <-summed)
}

func TestLoops(t *testing.T) {
	fmt.Println("up")
	for n := 0; ; n++ {
		if _, err := os.Stat("go"); err == nil {
			Must(n)
			return
		}
	}
}
`}
	maps.Copy(files, shop)
	dir := tree(t, files)
	owner := nytetest.New(t).Owner()
	zero := 0

	id := owner.Call("debug.launch", params{"folder": dir, "kind": "test", "path": ".", "run": "^TestWaits$", "keep": true, "breakpoints": []params{{"path": "price.go", "line": 26}}}).Decode[outcome]("").Session.ID
	listed := owner.Call("debug.threads", params{"session": id}).Decode[[]debug.Thread]("threads")
	at := listed[0]
	if !at.Current || at.Status != debug.Stopped || at.Reason != "breakpoint" || at.Frames[0].Path != "price.go" || at.Frames[1].Path != "wait_test.go" {
		t.Errorf("the first thread is %+v, want the one at the stop with its stack", at)
	}
	other := slices.IndexFunc(listed, func(thread debug.Thread) bool {
		return len(thread.Frames) > 0 && thread.Frames[0].Function == "shop.waits"
	})
	if other < 1 {
		t.Fatalf("the threads are %+v, want the goroutine that waits at its place in the folder", listed)
	}
	if waiting := listed[other]; waiting.Status != debug.Stopped || waiting.Current || waiting.Above == 0 || waiting.Frames[0].Line != 10 {
		t.Errorf("the goroutine that waits is %+v, want it stopped with the others, under the runtime's frames", waiting)
	}
	stack := owner.Call("debug.stack", params{"session": id, "thread": listed[other].ID}).Decode[[]debug.Frame]("frames")
	if !slices.ContainsFunc(stack, func(f debug.Frame) bool { return f.Function == "shop.waits" }) {
		t.Errorf("its stack is %+v", stack)
	}
	set := owner.Call("debug.set", params{"session": id, "name": "sum", "value": "7"}).Decode[outcome]("")
	differ(t, "a variable that was set", []string{value(t, set.Values, "sum"), local(t, set.Session.Stop, "sum")}, []string{"7", "7"})

	// A client that joins now has what was printed before the stop.
	following := owner.Watch("debug.watch", params{"session": id, "printed": zero})
	first := until(following, func(debug.Session) bool { return true })
	differ(t, "what the first event has", *first.Printed, debug.Printed{Next: 16, Text: "first\ntotal 450\n"})
	owner.Call("debug.continue", params{"session": id}).AssertOK()
	text := ""
	until(following, func(s debug.Session) bool { text += s.Printed.Text; return s.Status == debug.Ended })
	differ(t, "what came after", text, "last 7\nPASS\n")

	// A breakpoint is changed while the test runs.
	id = owner.Call("debug.launch", params{"folder": dir, "kind": "test", "path": ".", "run": "^TestLoops$", "wait": zero}).Decode[outcome]("").Session.ID
	until(owner.Watch("debug.watch", params{"session": id}), func(s debug.Session) bool { return s.Output == "up\n" })
	bound := owner.Call("debug.breakpoint", params{"session": id, "path": "price.go", "line": 33}).Decode[outcome]("").Session
	differ(t, "a breakpoint set while it runs", []any{bound.Status, bound.Breakpoints}, []any{debug.Running, []debug.Breakpoint{{Path: "price.go", Line: 33, Bound: true}}})
	touch(t, dir, "go")
	differ(t, "the stop there", place(owner.Call("debug.continue", params{"session": id}).Decode[outcome]("").Session.Stop), "price.go:33 in shop.Must on breakpoint")
	owner.Call("debug.stop", params{"session": id}).AssertOK()
}
