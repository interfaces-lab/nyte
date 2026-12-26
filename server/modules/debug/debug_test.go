package debug_test

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest/enginetest"
	"github.com/interfaces-lab/nyte/server/modules/code"
	"github.com/interfaces-lab/nyte/server/modules/debug"
)

type params = nytetest.Params

// outcome is what the calls that start or move a session answer.
type outcome struct {
	Session *debug.Session `json:"session"`
	Values  []debug.Value  `json:"values"`
	Answer  code.Answer    `json:"answer"`
}

func TestMain(m *testing.M) {
	switch kind := os.Getenv(fakeVar); kind {
	case "":
	case "sleeps":
		time.Sleep(10 * time.Minute)
		return
	default:
		serveFake(kind, os.Args[1:])
		return
	}
	self, err := os.Executable()
	if err != nil {
		panic(err)
	}
	// A row is data: these are all the engine is told of the fake adapter.
	debug.Adapters = append(debug.Adapters, fakeRows(self)...)
	builds, served := fetchedRows(self)
	debug.Adapters = append(debug.Adapters, builds...)
	code := m.Run()
	served.Close()
	os.Exit(code)
}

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

// cart is a program of the fake's: it adds up three prices in a function,
// and prints the total.
const cart = `set total 0
enter add
set price 450
set total 450
set price 1200
set total 1650
# the last one
set price 300
set total 1950
leave
print total 1950
exit 0
`

func differ[T any](t *testing.T, what string, got, want T) {
	t.Helper()
	if g, w := fmt.Sprintf("%+v", got), fmt.Sprintf("%+v", want); g != w {
		t.Errorf("%s:\n got %s\nwant %s", what, g, w)
	}
}

// gone says the processes are gone.
func gone(t *testing.T, pids ...string) {
	t.Helper()
	for _, text := range pids {
		pid, err := strconv.Atoi(text)
		if err != nil || pid <= 1 {
			t.Fatalf("%q is not a PID", text)
		}
		// One that has ended is there until its parent, or the system in its
		// place, has asked how.
		state, _ := exec.CommandContext(t.Context(), "ps", "-o", "stat=", "-p", text).Output()
		if err := syscall.Kill(pid, 0); err != syscall.ESRCH && !strings.HasPrefix(string(state), "Z") && len(state) > 0 {
			t.Errorf("process %d is still there (%v, %s)", pid, err, state)
		}
	}
}

func local(t *testing.T, at *debug.Stop, name string) string {
	t.Helper()
	i := slices.IndexFunc(at.Locals, func(v debug.Variable) bool { return v.Name == name })
	if i < 0 {
		t.Fatalf("the stop has no local %s among %+v", name, at.Locals)
	}
	return at.Locals[i].Value
}

func place(at *debug.Stop) string {
	if at == nil {
		return "nowhere"
	}
	return fmt.Sprintf("%s:%d in %s on %s", at.Path, at.Line, at.Function, at.Reason)
}

func unchecked(a code.Answer) []string {
	gaps := []string{}
	for _, gap := range a.Unchecked {
		gaps = append(gaps, gap.What+" ("+gap.Why+")")
	}
	return gaps
}

// started follows the one session there is, once a call that has not
// answered yet has started it.
func started(t *testing.T, owner *nytetest.Client) *nytetest.Stream {
	t.Helper()
	var running []string
	for deadline := time.Now().Add(nytetest.Patience); len(running) == 0; runtime.Gosched() {
		if running = sessions(t, owner, nil); time.Now().After(deadline) {
			t.Fatal("the call started no session")
		}
	}
	return owner.Watch("debug.watch", params{"session": running[0]})
}

// until waits for an event of a session that passes.
func until(following *nytetest.Stream, passes func(debug.Session) bool) debug.Session {
	return following.Until(func(event *nytetest.JSON) bool { return passes(event.Decode[debug.Session]("")) }).Decode[debug.Session]("")
}

// stops waits for a program that runs to stop by itself. A call that
// continues it would take it past a stop it is at already.
func stops(owner *nytetest.Client, id string) *debug.Stop {
	return until(owner.Watch("debug.watch", params{"session": id}), func(s debug.Session) bool { return s.Status == debug.Stopped }).Stop
}

func sessions(t *testing.T, owner *nytetest.Client, with params) []string {
	t.Helper()
	ids := []string{}
	for _, s := range owner.Call("debug.list", with).Decode[[]debug.Session]("sessions") {
		ids = append(ids, s.ID)
	}
	return ids
}

func TestOneCallRunsToABreakpointAndAnswersWithThePlaceTheLocalsAndWhatWasAskedThenLeavesNothing(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{"shop/cart.fake": cart})
	owner := nytetest.New(t).Owner()

	got := owner.Call("debug.launch", params{
		"folder": dir, "kind": "program", "path": "shop/cart.fake", "args": []string{"--fast", "now"},
		"breakpoints": []params{{"path": "shop/cart.fake", "line": 6}},
		"evaluate":    []string{"price", "nothing"},
	}).Decode[outcome]("")

	s := got.Session
	if s == nil || s.Stop == nil {
		t.Fatalf("the call answered %+v, want a session at a stop", got)
	}
	differ(t, "the place", place(s.Stop), "shop/cart.fake:6 in add on breakpoint")
	differ(t, "its text", s.Stop.Text, "set total 1650")
	differ(t, "the frames", s.Stop.Frames[:3], []debug.Frame{
		{Index: 0, Function: "add", Path: "shop/cart.fake", Line: 6},
		{Index: 1, Function: "main", Path: "shop/cart.fake", Line: 6},
		{Index: 2, Function: "runtime.start0", Path: "/fake/runtime/start.fake", Line: 1},
	})
	if len(s.Stop.Frames) != 8 || s.Stop.More != 24 {
		t.Errorf("the stop has %d frames and %d more, want 8 of the 32", len(s.Stop.Frames), s.Stop.More)
	}
	names := []string{}
	for _, v := range s.Stop.Locals {
		names = append(names, v.Name+" "+v.Type)
	}
	differ(t, "the locals, without the one that is not the program's", names, []string{"adapter int", "args string", "total int", "price int"})
	differ(t, "the arguments", local(t, s.Stop, "args"), "--fast now")
	differ(t, "total, with the line it stopped at not run", local(t, s.Stop, "total"), "450")
	differ(t, "what was evaluated", got.Values, []debug.Value{{Expression: "price", Type: "string", Value: "1200"}, {Expression: "nothing", Error: "no variable nothing"}})
	differ(t, "what is not in the answer", unchecked(got.Answer), []string{"nothing (not evaluated: no variable nothing)"})
	if got.Answer.State != code.Partial || got.Answer.Provider != "fake" {
		t.Errorf("the answer is %+v, want partial from fake", got.Answer)
	}
	if s.Status != debug.Ended || s.End == nil || s.End.Why != debug.Asked {
		t.Errorf("the session is %s, ended %+v, want it ended as asked", s.Status, s.End)
	}
	if strings.Contains(s.Output, "talk") {
		t.Errorf("the output has the adapter's own talk: %q", s.Output)
	}

	gone(t, local(t, s.Stop, "adapter"))
	differ(t, "the sessions left", sessions(t, owner, nil), []string{})
	owner.Call("debug.evaluate", params{"session": s.ID, "expressions": []string{"price"}}).AssertCode(api.CodeEnded)
}

func TestABreakpointStopsOnlyWhenItsConditionHoldsAndAtTheHitAskedFor(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{"loop.fake": "set i 0\nset i 1\nset i 2\nset i 3\nprint done\n"})
	owner := nytetest.New(t).Owner()
	launch := func(at ...params) outcome {
		return owner.Call("debug.launch", params{"folder": dir, "kind": "program", "path": "loop.fake", "breakpoints": at, "evaluate": []string{"i"}}).Decode[outcome]("")
	}

	when := launch(params{"path": "loop.fake", "line": 2}, params{"path": "loop.fake", "line": 4, "condition": "i == 2"}, params{"path": "loop.fake", "line": 5, "condition": "i == 9"})
	differ(t, "the first stop", place(when.Session.Stop), "loop.fake:2 in main on breakpoint")
	held := launch(params{"path": "loop.fake", "line": 3, "condition": "i == 7"}, params{"path": "loop.fake", "line": 4, "condition": "i == 2"})
	differ(t, "the stop where the condition holds", place(held.Session.Stop), "loop.fake:4 in main on breakpoint")
	differ(t, "i there", held.Values[0].Value, "2")
	if held.Answer.State != code.Complete {
		t.Errorf("the answer is %+v, want complete", held.Answer)
	}

	loop := tree(t, map[string]string{"loop.fake": "set i 0\nenter a\nleave\nenter a\nleave\n"})
	hit := owner.Call("debug.launch", params{"folder": loop, "kind": "program", "path": "loop.fake", "breakpoints": []params{{"path": "loop.fake", "line": 3, "hits": 2}, {"path": "loop.fake", "line": 5, "hits": 1}}}).Decode[outcome]("")
	differ(t, "the stop at the hit asked for", place(hit.Session.Stop), "loop.fake:5 in a on breakpoint")
}

func TestAProgramThatEndsBeforeAnyBreakpointAnswersWithItsExitCodeAndABreakpointOnNoCodeIsSaid(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{"cart.fake": cart, "fails.fake": "print before\nexit 3\nset late 1\n"})
	owner := nytetest.New(t).Owner()

	never := owner.Call("debug.launch", params{"folder": dir, "kind": "program", "path": "fails.fake", "breakpoints": []params{{"path": "fails.fake", "line": 3}}}).Decode[outcome]("")
	s := never.Session
	if s.Status != debug.Ended || s.Stop != nil || s.End == nil || s.End.Why != debug.Exited || s.End.Code == nil || *s.End.Code != 3 {
		t.Fatalf("the session is %s at %s, ended %+v, want it ended with the program's exit code 3 and no stop", s.Status, place(s.Stop), s.End)
	}
	differ(t, "what it printed", s.Output, "before\n")
	differ(t, "its breakpoints", s.Breakpoints, []debug.Breakpoint{{Path: "fails.fake", Line: 3, Bound: true}})
	if never.Answer.State != code.Complete {
		t.Errorf("the answer is %+v, want complete: that the program ended is an answer", never.Answer)
	}

	// The comment has no code, and nothing else was asked for: nothing runs.
	none := owner.Call("debug.launch", params{"folder": dir, "kind": "program", "path": "cart.fake", "breakpoints": []params{{"path": "cart.fake", "line": 7}}}).Decode[outcome]("")
	if none.Answer.State != code.Unavailable || none.Session.Output != "" {
		t.Errorf("the answer is %+v with the output %q, want unavailable and the program not run", none.Answer, none.Session.Output)
	}
	differ(t, "why", none.Answer.Reason, "cart.fake:7 did not bind (no code at line 7); the program was not run")

	// Beside one that binds, it is named and the program runs.
	some := owner.Call("debug.launch", params{"folder": dir, "kind": "program", "path": "cart.fake", "breakpoints": []params{{"path": "cart.fake", "line": 7}, {"path": "cart.fake", "line": 9}}}).Decode[outcome]("")
	differ(t, "the stop", place(some.Session.Stop), "cart.fake:9 in add on breakpoint")
	differ(t, "what is not in the answer", unchecked(some.Answer), []string{"cart.fake:7 (did not bind: no code at line 7)"})
	differ(t, "its breakpoints", some.Session.Breakpoints, []debug.Breakpoint{{Path: "cart.fake", Line: 7, Message: "no code at line 7"}, {Path: "cart.fake", Line: 9, Bound: true}})

	// A later answer does not say it again.
	kept := owner.Call("debug.launch", params{"folder": dir, "kind": "program", "path": "cart.fake", "keep": true, "breakpoints": []params{{"path": "cart.fake", "line": 7}, {"path": "cart.fake", "line": 9}}}).Decode[outcome]("")
	differ(t, "what is not in the first answer", unchecked(kept.Answer), []string{"cart.fake:7 (did not bind: no code at line 7)"})
	after := owner.Call("debug.next", params{"session": kept.Session.ID}).Decode[outcome]("")
	if after.Answer.State != code.Complete || len(after.Session.Breakpoints) != 2 {
		t.Errorf("the next answer is %+v with the breakpoints %+v, want complete", after.Answer, after.Session.Breakpoints)
	}
	owner.Call("debug.stop", params{"session": kept.Session.ID}).AssertOK()

	// An empty line is moved to the code under it.
	moved := owner.Call("debug.launch", params{"folder": tree(t, map[string]string{"gap.fake": "set a 1\n\nset a 2\n"}), "kind": "program", "path": "gap.fake", "breakpoints": []params{{"path": "gap.fake", "line": 2}}}).Decode[outcome]("")
	differ(t, "the stop", place(moved.Session.Stop), "gap.fake:3 in main on breakpoint")
	differ(t, "its breakpoint", moved.Session.Breakpoints, []debug.Breakpoint{{Path: "gap.fake", Line: 2, Bound: true, Moved: 3}})
}

func TestAnExceptionNothingCatchesStopsTheProgramAtTheFoldersOwnFrameWithWhatItSays(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{"cart.fake": "set total -5\nenter must\npanic negative total -5\n"})
	owner := nytetest.New(t).Owner()

	got := owner.Call("debug.launch", params{"folder": dir, "kind": "program", "path": "cart.fake"}).Decode[outcome]("")
	at := got.Session.Stop
	differ(t, "the place", place(at), "cart.fake:3 in must on exception")
	differ(t, "what it says", at.Message, "panic: negative total -5")
	if at.Above != 1 || at.Frames[0].Index != 1 {
		t.Errorf("the place is under %d frames, its own index %d; want the runtime's one frame above it", at.Above, at.Frames[0].Index)
	}
	differ(t, "total", local(t, at, "total"), "-5")
}

func TestAStopAtAFrameTheAdapterHasNoLineForHasNone(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{})
	program := `answer stackTrace {"stackFrames": [{"id": 1, "name": "eval", "source": {"path": "` + dir + `/cart.fake"}, "line": 0}, {"id": 2, "name": "main", "source": {"path": "` + dir + `/cart.fake"}, "line": -1}]}` + "\nset a 1\n"
	if err := os.WriteFile(filepath.Join(dir, "cart.fake"), []byte(program), 0o644); err != nil {
		t.Fatal(err)
	}
	owner := nytetest.New(t).Owner()

	kept := owner.Call("debug.launch", params{"folder": dir, "kind": "program", "path": "cart.fake", "keep": true, "breakpoints": []params{{"path": "cart.fake", "line": 2}}}).Decode[outcome]("").Session
	differ(t, "the frames", kept.Stop.Frames, []debug.Frame{{Function: "eval", Path: "cart.fake"}, {Index: 1, Function: "main", Path: "cart.fake"}})
	differ(t, "the stop's own line and text", []any{kept.Stop.Line, kept.Stop.Text}, []any{0, ""})
	stale := owner.Call("debug.next", params{"session": kept.ID, "stop": 9}).AssertCode(api.CodeConflict).Err()
	differ(t, "where a call for another stop says it is", stale.Message, "the program is not at its stop 9 any more: it is stopped now at cart.fake, with no line, in eval on breakpoint. Nothing was done")
}

func TestAStopSaysWhatOfItTheAdapterDidNotAnswer(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		arranged, at string
		gaps         []string
	}{
		{"refuse stackTrace", ":0 in  on breakpoint", []string{"the stack (not read: fake refused stackTrace: not now)", "a (not evaluated: fake refused stackTrace: not now)"}},
		{`answer stackTrace {"stackFrames": []}`, ":0 in  on breakpoint", []string{"a (not evaluated: the thread has no frames)"}},
		{"refuse scopes", "cart.fake:3 in main on breakpoint", []string{"the local variables (not read: fake refused scopes: not now)"}},
	} {
		t.Run(tc.arranged, func(t *testing.T) {
			t.Parallel()
			dir := tree(t, map[string]string{"cart.fake": "set a 1\n" + tc.arranged + "\nset a 2\n"})
			owner := nytetest.New(t).Owner()
			got := owner.Call("debug.launch", params{"folder": dir, "kind": "program", "path": "cart.fake", "breakpoints": []params{{"path": "cart.fake", "line": 3}}, "evaluate": []string{"a"}}).Decode[outcome]("")
			differ(t, "the stop", place(got.Session.Stop), tc.at)
			differ(t, "what is not in the answer", unchecked(got.Answer), tc.gaps)
		})
	}
}

func TestLogpointsAnswerWithEveryHitOverTheWholeRunAndNeverStopIt(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{"cart.fake": cart})
	owner := nytetest.New(t).Owner()

	got := owner.Call("debug.launch", params{"folder": dir, "kind": "program", "path": "cart.fake", "breakpoints": []params{
		{"path": "cart.fake", "line": 4, "log": "price={price} total={total}"},
		{"path": "cart.fake", "line": 6, "log": "price={price} total={total}"},
		{"path": "cart.fake", "line": 9, "log": "price={price}", "condition": "total == 1"},
	}}).Decode[outcome]("")

	differ(t, "the hits", got.Session.Logged, []debug.Hit{{Path: "cart.fake", Line: 4, Text: "price=450 total=0"}, {Path: "cart.fake", Line: 6, Text: "price=1200 total=450"}})
	differ(t, "the program's own output", got.Session.Output, "total 1950\n")
	if s := got.Session; s.Stop != nil || s.End == nil || s.End.Why != debug.Exited || *s.End.Code != 0 || got.Answer.State != code.Complete {
		t.Errorf("the session ended %+v at %s with the answer %+v, want it run to its end, complete", s.End, place(s.Stop), got.Answer)
	}

	// More hits than are kept are counted.
	var many strings.Builder
	for range 250 {
		many.WriteString("set n 1\n")
	}
	breakpoints := []params{}
	for line := 1; line <= 30; line++ {
		breakpoints = append(breakpoints, params{"path": "many.fake", "line": line, "log": strings.Repeat("x", 300)})
	}
	long := owner.Call("debug.launch", params{"folder": tree(t, map[string]string{"many.fake": many.String()}), "kind": "program", "path": "many.fake", "breakpoints": breakpoints}).Decode[outcome]("")
	if hits := long.Session.Logged; len(hits) != 30 || len(hits[0].Text) != 200 || hits[0].Cut != 100 {
		t.Errorf("there are %d hits, the first of %d bytes with %d cut; want 30, each cut at 200 bytes", len(hits), len(hits[0].Text), hits[0].Cut)
	}
}

func TestASessionThatIsKeptIsMovedAskedListedAndStopped(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{"cart.fake": cart})
	owner := nytetest.New(t).Owner()
	call := func(method string, with params) outcome {
		t.Helper()
		return owner.Call(method, with).Decode[outcome]("")
	}

	first := call("debug.launch", params{"folder": dir, "kind": "program", "path": "cart.fake", "keep": true, "breakpoints": []params{{"path": "cart.fake", "line": 1}}})
	id := first.Session.ID
	if first.Session.Status != debug.Stopped || first.Session.End != nil {
		t.Fatalf("the session is %s, ended %+v; want it kept at its stop", first.Session.Status, first.Session.End)
	}
	differ(t, "the sessions there are", sessions(t, owner, nil), []string{id})

	differ(t, "after next", place(call("debug.next", params{"session": id}).Session.Stop), "cart.fake:2 in main on step")
	// Stepping over the call runs all of add.
	over := call("debug.next", params{"session": id, "evaluate": []string{"total"}})
	differ(t, "after next over the call", place(over.Session.Stop), "cart.fake:11 in main on step")
	differ(t, "total after it", over.Values[0].Value, "1950")
	differ(t, "the program's output since its last stop", call("debug.next", params{"session": id}).Session.Output, "total 1950\n")
	call("debug.stop", params{"session": id})

	second := call("debug.launch", params{"folder": dir, "kind": "program", "path": "cart.fake", "keep": true, "breakpoints": []params{{"path": "cart.fake", "line": 2}}})
	id = second.Session.ID
	differ(t, "after stepping in", place(call("debug.step_in", params{"session": id}).Session.Stop), "cart.fake:3 in add on step")
	differ(t, "after three more lines", place(call("debug.next", params{"session": id, "count": 3}).Session.Stop), "cart.fake:6 in add on step")

	stack := owner.Call("debug.stack", params{"session": id}).Decode[struct {
		Frames []debug.Frame `json:"frames"`
		More   int           `json:"more"`
	}]("")
	if len(stack.Frames) != 32 || stack.More != 0 || stack.Frames[1].Function != "main" {
		t.Errorf("debug.stack lists %d frames and %d more, the second %+v; want all 32", len(stack.Frames), stack.More, stack.Frames[1])
	}
	one := 1
	listed := owner.Call("debug.variables", params{"session": id, "frame": one}).Decode[[]debug.Variable]("variables")
	differ(t, "the variables of a frame", listed[len(listed)-2:], []debug.Variable{{Name: "total", Type: "int", Value: "450"}, {Name: "price", Type: "int", Value: "1200"}})

	// Evaluating runs code in the program: this one assigns.
	set := call("debug.evaluate", params{"session": id, "expressions": []string{"tags=hot,new", "total"}})
	differ(t, "what was evaluated", set.Values, []debug.Value{{Expression: "tags=hot,new", Type: "string", Value: "hot,new"}, {Expression: "total", Type: "string", Value: "450"}})
	tags := slices.IndexFunc(owner.Call("debug.variables", params{"session": id}).Decode[[]debug.Variable]("variables"), func(v debug.Variable) bool { return v.Name == "tags" })
	inside := owner.Call("debug.variables", params{"session": id, "ref": 10 + tags}).Decode[[]debug.Variable]("variables")
	differ(t, "what is inside a variable", inside, []debug.Variable{{Name: "0", Type: "string", Value: "hot"}, {Name: "1", Type: "string", Value: "new"}})

	differ(t, "after stepping out", place(call("debug.step_out", params{"session": id}).Session.Stop), "cart.fake:11 in main on step")
	owner.Call("debug.stop", params{"session": id}).AssertOK()

	// A place to run to is a breakpoint that is gone once the program stops.
	third := call("debug.launch", params{"folder": dir, "kind": "program", "path": "cart.fake", "keep": true, "breakpoints": []params{{"path": "cart.fake", "line": 2}}})
	id = third.Session.ID
	nowhere := call("debug.continue", params{"session": id, "to": params{"path": "cart.fake", "line": 7}})
	if nowhere.Answer.State != code.Unavailable || nowhere.Answer.Reason != "cart.fake:7 did not bind (no code at line 7); nothing ran" || place(nowhere.Session.Stop) != "cart.fake:2 in main on breakpoint" {
		t.Errorf("running to a line with no code answered %+v at %s; want unavailable, and the program where it was", nowhere.Answer, place(nowhere.Session.Stop))
	}
	to := call("debug.continue", params{"session": id, "to": params{"path": "cart.fake", "line": 9}})
	differ(t, "after running to a place", place(to.Session.Stop), "cart.fake:9 in add on breakpoint")
	differ(t, "the breakpoints left", to.Session.Breakpoints, []debug.Breakpoint{{Path: "cart.fake", Line: 2, Bound: true}})

	set9 := call("debug.breakpoint", params{"session": id, "path": "cart.fake", "line": 11}).Session.Breakpoints
	differ(t, "the breakpoints after one more", set9, []debug.Breakpoint{{Path: "cart.fake", Line: 2, Bound: true}, {Path: "cart.fake", Line: 11, Bound: true}})
	differ(t, "after continuing", place(call("debug.continue", params{"session": id}).Session.Stop), "cart.fake:11 in main on breakpoint")
	owner.Call("debug.breakpoint", params{"session": id, "path": "cart.fake", "line": 4, "remove": true}).AssertCode(api.CodeNotFound)
	unset := call("debug.breakpoint", params{"session": id, "path": "cart.fake", "line": 7})
	if unset.Answer.State != code.Unavailable || unset.Answer.Reason != "cart.fake:7 did not bind (no code at line 7); nothing was set" || len(unset.Session.Breakpoints) != 2 {
		t.Errorf("a breakpoint on a line with no code is answered %+v with the breakpoints %+v; want unavailable, and nothing set", unset.Answer, unset.Session.Breakpoints)
	}

	had := unset.Session.Breakpoints
	kept := call("debug.breakpoint", params{"session": id, "path": "cart.fake", "line": 11, "condition": "total =="})
	if kept.Answer.State != code.Unavailable || !slices.Equal(kept.Session.Breakpoints, had) {
		t.Errorf("a condition the adapter can't read, for a line that has a breakpoint, is answered %+v with %+v; want unavailable, and the breakpoints as they were, %+v", kept.Answer, kept.Session.Breakpoints, had)
	}

	end := call("debug.continue", params{"session": id})
	if s := end.Session; s.Status != debug.Ended || s.Stop != nil || s.End.Why != debug.Exited || *s.End.Code != 0 {
		t.Errorf("continuing to the end left the session %s at %s, ended %+v; want the program exited with 0", s.Status, place(s.Stop), s.End)
	}
	differ(t, "the sessions left", sessions(t, owner, nil), []string{})
	if err := owner.Call("debug.next", params{"session": id}).AssertCode(api.CodeEnded).Err(); !strings.Contains(err.Message, "its program exited with 0") {
		t.Errorf("a call for the session that ended says %q, want why it ended", err.Message)
	}
	owner.Call("debug.next", params{"session": "nosuch"}).AssertCode(api.CodeNotFound)
}

func TestTheStreamOfASessionSendsTheStopsItsCallsAnswerWith(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{"cart.fake": cart})
	owner := nytetest.New(t).Owner()

	// An editor starts the session without waiting, and follows it.
	zero := 0
	started := owner.Call("debug.launch", params{"folder": dir, "kind": "program", "path": "cart.fake", "wait": zero, "breakpoints": []params{{"path": "cart.fake", "line": 6}}}).Decode[outcome]("")
	id := started.Session.ID
	watched := owner.Watch("debug.watch", params{"session": id})
	at := func(status debug.Status) debug.Session {
		t.Helper()
		return watched.Until(func(event *nytetest.JSON) bool { return event.Decode[debug.Session]("").Status == status }).Decode[debug.Session]("")
	}

	first := at(debug.Stopped)
	differ(t, "the stop the stream sends", place(first.Stop), "cart.fake:6 in add on breakpoint")
	differ(t, "total in it", local(t, first.Stop, "total"), "450")

	stepped := owner.Call("debug.next", params{"session": id}).Decode[outcome]("")
	// An event is the session as it is then, so one that follows slowly may
	// not see it run between two stops.
	next := until(watched, func(s debug.Session) bool { return s.Stop != nil && s.Stop.Number != first.Stop.Number })
	differ(t, "the stop the stream sends next", next.Stop, stepped.Session.Stop)

	owner.Call("debug.breakpoint", params{"session": id, "path": "cart.fake", "line": 6, "remove": true}).AssertOK()
	owner.Call("debug.continue", params{"session": id}).AssertOK()
	last := at(debug.Ended)
	if last.End == nil || last.End.Why != debug.Exited || last.Output != "total 1950\n" {
		t.Errorf("the last event is %+v, want the program exited after it printed", last)
	}
	watched.End().AssertOK()
}

func TestASessionNothingAsksAnythingOfEndsAndSoDoesAllItStarted(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{"fork.fake": "fork\nset a 1\nwait\n"})
	app := nytetest.New(t)
	owner := app.Owner()

	kept := owner.Call("debug.launch", params{"folder": dir, "kind": "program", "path": "fork.fake", "keep": true, "breakpoints": []params{{"path": "fork.fake", "line": 2}}}).Decode[outcome]("")
	adapter, child := local(t, kept.Session.Stop, "adapter"), local(t, kept.Session.Stop, "child")
	differ(t, "the sessions there are", sessions(t, owner, nil), []string{kept.Session.ID})
	// A stop of the server would end it, and server.work says so.
	debugging := owner.Call("server.work", nil).JSON().Count("debugging", 1)
	debugging.Equals("debugging.0.session", kept.Session.ID).Equals("debugging.0.target", "fork.fake").Equals("debugging.0.folder", dir)

	app.Clock().Pass(10 * time.Minute)
	for deadline := time.Now().Add(nytetest.Patience); len(sessions(t, owner, nil)) > 0; runtime.Gosched() {
		if time.Now().After(deadline) {
			t.Fatal("the session is still there")
		}
	}
	gone(t, adapter, child)
	if err := owner.Call("debug.stack", params{"session": kept.Session.ID}).AssertCode(api.CodeEnded).Err(); !strings.Contains(err.Message, "nothing asked it anything for 10 minutes") {
		t.Errorf("a call for the session that idled out says %q", err.Message)
	}
	differ(t, "the sessions left", sessions(t, owner, nil), []string{})
}

func TestAWaitThatIsOverAnswersPartialAndEndsTheProgramUnlessTheSessionIsKept(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{"waits.fake": "fork\nprint began\nwait\nset after 1\nexit 0\n"})
	app := nytetest.New(t)
	owner := app.Owner()

	seven := 7
	once := owner.Watch("debug.launch", params{"folder": dir, "kind": "program", "path": "waits.fake", "wait": seven, "breakpoints": []params{{"path": "waits.fake", "line": 5}}})
	following := started(t, owner)
	until(following, func(s debug.Session) bool { return s.Output == "began\n" })
	following.Cancel()
	app.Clock().Pass(7 * time.Second)
	got := once.End().Decode[outcome]("")
	differ(t, "what is not in the answer", unchecked(got.Answer), []string{"the program (still running after 7 s, and was ended)"})
	if s := got.Session; got.Answer.State != code.Partial || s.Status != debug.Ended || s.End.Why != debug.TimedOut || s.Output != "began\n" {
		t.Errorf("the answer is %+v and the session %+v; want partial, the session ended, with what it printed", got.Answer, s)
	}
	differ(t, "the sessions left", sessions(t, owner, nil), []string{})

	kept := owner.Watch("debug.launch", params{"folder": dir, "kind": "program", "path": "waits.fake", "wait": seven, "keep": true, "breakpoints": []params{{"path": "waits.fake", "line": 5}}})
	following = started(t, owner)
	until(following, func(s debug.Session) bool { return s.Output == "began\n" })
	following.Cancel()
	app.Clock().Pass(7 * time.Second)
	got = kept.End().Decode[outcome]("")
	differ(t, "what is not in the answer of the kept one", unchecked(got.Answer), []string{"the program (still running after 7 s)"})
	if got.Session.Status != debug.Running {
		t.Fatalf("the kept session is %s, want it running", got.Session.Status)
	}
	id := got.Session.ID
	owner.Call("debug.next", params{"session": id}).AssertCode(api.CodeConflict)
	owner.Call("debug.evaluate", params{"session": id, "expressions": []string{"child"}}).AssertCode(api.CodeConflict)

	paused := owner.Call("debug.pause", params{"session": id, "evaluate": []string{"adapter", "child"}}).Decode[outcome]("")
	differ(t, "where it was paused", place(paused.Session.Stop), "waits.fake:4 in main on pause")
	differ(t, "where continuing takes it", place(owner.Call("debug.continue", params{"session": id}).Decode[outcome]("").Session.Stop), "waits.fake:5 in main on breakpoint")

	stopped := owner.Call("debug.stop", params{"session": id}).Decode[outcome]("")
	if s := stopped.Session; s.Status != debug.Ended || s.End.Why != debug.StoppedByOwner || place(s.Stop) != "waits.fake:5 in main on breakpoint" {
		t.Errorf("debug.stop answered %+v, want the session ended where it was", s)
	}
	gone(t, paused.Values[0].Value, paused.Values[1].Value)
}

func TestCancelingTheCallAndStoppingTheServerEndEverythingASessionStarted(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{"waits.fake": "fork\npids\nset a 1\nwait\n"})
	app := nytetest.New(t)
	owner := app.Owner()

	// The call has no answer yet, so its session is found in the list.
	canceled := owner.Watch("debug.launch", params{"folder": dir, "kind": "program", "path": "waits.fake"})
	following := started(t, owner)
	printed := until(following, func(s debug.Session) bool { return strings.Contains(s.Output, "child=") }).Output
	canceled.Cancel()
	canceled.End().AssertCode(api.CodeCanceled)
	until(following, func(s debug.Session) bool { return s.Status == debug.Ended })
	gone(t, strings.Fields(strings.NewReplacer("adapter=", "", "child=", "").Replace(printed))...)
	differ(t, "the sessions left", sessions(t, owner, nil), []string{})

	kept := owner.Call("debug.launch", params{"folder": dir, "kind": "program", "path": "waits.fake", "keep": true, "breakpoints": []params{{"path": "waits.fake", "line": 3}}}).Decode[outcome]("")
	app.Close()
	gone(t, local(t, kept.Session.Stop, "adapter"), local(t, kept.Session.Stop, "child"))
}

func TestASessionThatIsStoppedWhileItStartsLeavesNothingRunning(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{"cart.marks": cart})
	app := nytetest.New(t)
	owner := app.Owner()

	zero := 0
	for range 10 {
		id := owner.Call("debug.launch", params{"folder": dir, "kind": "program", "path": "cart.marks", "wait": zero}).Decode[outcome]("").Session.ID
		owner.Call("debug.stop", params{"session": id}).AssertOK()
	}
	// The server lists each process it has started and not seen the end of.
	left, err := os.ReadDir(filepath.Join(app.Home(), "trees"))
	if err != nil || len(left) > 0 {
		t.Errorf("%d of 10 adapters outlasted the stop of their session (%v)", len(left), err)
	}
}

func TestAnAdapterThatReadsNothingMoreIsEndedByAStop(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{"cart.marks": "hold setBreakpoints never\nprint held\nwait\n"})
	owner := nytetest.New(t).Owner()
	zero := 0

	id := owner.Call("debug.launch", params{"folder": dir, "kind": "program", "path": "cart.marks", "wait": zero}).Decode[outcome]("").Session.ID
	until(owner.Watch("debug.watch", params{"session": id}), func(s debug.Session) bool { return s.Output == "held\n" })
	owner.Watch("debug.breakpoint", params{"session": id, "path": "cart.marks", "line": 2})
	awaits(filepath.Join(dir, "never.asked"))
	// More than the socket holds, so that the engine is still writing it.
	owner.Watch("debug.exceptions", params{"session": id, "stops": slices.Repeat([]string{"all"}, 2_500)})
	for set := false; !set; {
		set = slices.ContainsFunc(owner.Call("debug.exceptions", params{"session": id}).Decode[[]debug.Exceptions]("exceptions"), func(e debug.Exceptions) bool { return e.Filter == "all" && e.Stops })
	}

	owner.Call("debug.stop", params{"session": id}).AssertOK()
}

func TestAnAdapterThatExitsEndsItsSessionAndWhatItLeftRunning(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{"crash.fake": "fork\nset a 1\ncrash\n"})
	owner := nytetest.New(t).Owner()

	kept := owner.Call("debug.launch", params{"folder": dir, "kind": "program", "path": "crash.fake", "keep": true, "breakpoints": []params{{"path": "crash.fake", "line": 2}}}).Decode[outcome]("")
	adapter, child := local(t, kept.Session.Stop, "adapter"), local(t, kept.Session.Stop, "child")

	got := owner.Call("debug.continue", params{"session": kept.Session.ID}).Decode[outcome]("")
	if s := got.Session; got.Answer.State != code.Unavailable || s.Status != debug.Ended || s.End.Why != debug.Failed {
		t.Errorf("the answer is %+v and the session %+v, ended %+v; want unavailable, the session ended as failed", got.Answer, s, s.End)
	}
	differ(t, "why", got.Answer.Reason, "fake exited; it said: the fake fell over")
	gone(t, adapter, child)
	differ(t, "the sessions left", sessions(t, owner, nil), []string{})
}

func TestAChatHasItsOwnSessionsUpToFourAndTheyEndWhenItsRunDoes(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{"cart.fake": cart, "waits.fake": "set a 1\nwait\n"})
	app := nytetest.New(t)
	owner := app.Owner()
	chat, other := nytetest.NewID("chat"), nytetest.NewID("chat")
	owner.Call("chats.create", params{"id": chat, "folder": dir}).AssertOK()
	launch := func(chat string) *nytetest.Result {
		return owner.Call("debug.launch", params{"folder": dir, "kind": "program", "path": "cart.fake", "keep": true, "chat": chat, "breakpoints": []params{{"path": "cart.fake", "line": 6}}})
	}

	var own []string
	for range 4 {
		own = append(own, launch(chat).Decode[outcome]("").Session.ID)
	}
	slices.Sort(own)
	if err := launch(chat).AssertCode(api.CodeConflict).Err(); !strings.Contains(err.Message, "4 debug sessions already") {
		t.Errorf("a fifth session is refused with %q", err.Message)
	}
	theirs := launch(other).Decode[outcome]("").Session.ID
	differ(t, "the chat's sessions", sessions(t, owner, params{"chat": chat}), own)
	owner.Call("debug.next", params{"session": theirs, "chat": chat}).AssertCode(api.CodeNotFound)
	owner.Call("debug.next", params{"session": theirs, "chat": other}).AssertOK()

	// A call waits on one of them for a stop that does not come.
	owner.Call("debug.stop", params{"session": own[1]}).AssertOK()
	waits := owner.Call("debug.launch", params{"folder": dir, "kind": "program", "path": "waits.fake", "keep": true, "chat": chat, "breakpoints": []params{{"path": "waits.fake", "line": 1}}}).Decode[outcome]("").Session.ID
	following := owner.Watch("debug.watch", params{"session": waits})
	waiting := owner.Watch("debug.continue", params{"session": waits, "chat": chat})
	until(following, func(s debug.Session) bool { return s.Status == debug.Running })
	owner.Call("chats.send", params{"chat": chat, "id": nytetest.NewID("entry"), "text": "go"}).AssertOK()
	run := enginetest.New(app).Claim()
	run.Reply("done")
	run.Finish()
	ended := following.Until(func(event *nytetest.JSON) bool { return event.Decode[debug.Session]("").Status == debug.Ended }).Decode[debug.Session]("")
	if ended.End.Why != debug.RunEnded {
		t.Errorf("the session ended %+v, want it ended with its chat's run", ended.End)
	}
	differ(t, "what a call that waited on it is told", unchecked(waiting.End().Decode[outcome]("").Answer), []string{"the program (ended: its chat's run ended)"})
	for deadline := time.Now().Add(nytetest.Patience); len(sessions(t, owner, params{"chat": chat})) > 0; runtime.Gosched() {
		if time.Now().After(deadline) {
			t.Fatal("the chat still has sessions after its run ended")
		}
	}
	differ(t, "the sessions left", sessions(t, owner, nil), []string{theirs})
}

func TestWhatNoAdapterCanDoIsAnsweredUnavailableWithWhatIsMissing(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{
		"notes.txt": "words\n", "cart.absent": "set a 1\n", "cart.plain": "set a 1\nset a 2\n",
		"cart.asks": "set a 1\n", "cart.fake": cart, "broken.fake": "# broken: cart.fake:3: no such word\nset a 1\n",
	})
	owner := nytetest.New(t).Owner()
	launch := func(with params) outcome {
		t.Helper()
		with["folder"] = dir
		got := owner.Call("debug.launch", with).Decode[outcome]("")
		if got.Answer.State != code.Unavailable {
			t.Errorf("debug.launch %v answered %+v, want unavailable", with, got.Answer)
		}
		return got
	}

	differ(t, "a file no row debugs", strings.SplitN(launch(params{"kind": "program", "path": "notes.txt"}).Answer.Reason, ":", 2)[0], "no debug adapter debugs notes.txt")
	if err := os.MkdirAll(filepath.Join(dir, "above", "shop"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "above", "shop", "cart.fake"), nil, 0o644); err != nil {
		t.Fatal(err)
	}
	differ(t, "a folder with files to debug only under it", strings.SplitN(launch(params{"kind": "test", "path": "above"}).Answer.Reason, ":", 2)[0], "no debug adapter debugs a file in above itself, and the folders under it are not looked in")
	differ(t, "an adapter that is not installed", launch(params{"kind": "program", "path": "cart.absent"}).Answer.Reason,
		"absent is not installed: nyte-test-no-such-adapter is not on the PATH of the Nyte server; install the adapter of the test")
	differ(t, "a kind the row does not launch", launch(params{"kind": "binary", "path": "cart.fake"}).Answer.Reason, "fake launches no binary: it launches program, test")
	differ(t, "tests by name of a kind that has none", launch(params{"kind": "program", "path": "cart.fake", "run": "Total"}).Answer.Reason, "fake can't select what a program runs by name")
	differ(t, "a folder where a file is launched", launch(params{"kind": "program", "path": ".", "adapter": "fake"}).Answer.Reason, "fake launches a file as a program, and . is a folder")

	differ(t, "a logpoint of an adapter without them", launch(params{"kind": "program", "path": "cart.plain", "breakpoints": []params{{"path": "cart.plain", "line": 1, "log": "a={a}"}}}).Answer.Reason, "plain does not offer logpoints")
	differ(t, "a condition of an adapter without them", launch(params{"kind": "program", "path": "cart.plain", "breakpoints": []params{{"path": "cart.plain", "line": 1, "condition": "a == 1"}}}).Answer.Reason, "plain does not offer conditions on breakpoints")
	differ(t, "an adapter that asks its client to start a session", launch(params{"kind": "program", "path": "cart.asks"}).Answer.Reason, "asks asked its client for startDebugging, which Nyte does not do")

	broken := launch(params{"kind": "program", "path": "broken.fake", "breakpoints": []params{{"path": "broken.fake", "line": 2}}})
	differ(t, "a program the adapter refuses to launch", broken.Answer.Reason, "fake refused launch: the program does not build")
	differ(t, "what the adapter printed", broken.Session.Output, "cart.fake:3: no such word\n")
	differ(t, "the sessions left", sessions(t, owner, nil), []string{})

	listed := owner.Call("debug.adapters", params{"folder": dir, "path": "cart.absent"}).Decode[[]debug.Row]("adapters")
	differ(t, "the row for a file", listed, []debug.Row{{Name: "absent", Files: []string{"*.absent"}, State: "missing", Message: "nyte-test-no-such-adapter is not on the PATH of the Nyte server; install the adapter of the test", Launches: []string{"program", "test"}}})
	all := owner.Call("debug.adapters", params{"folder": dir}).Decode[[]debug.Row]("adapters")
	if all[0].Name != "dlv" || all[0].Build != nil || all[1].Name != "js-debug" || all[1].Build == nil || all[1].Build.Installed {
		t.Errorf("the rows begin %+v, want dlv, which Nyte fetches no build of, and js-debug, whose build it has not fetched", all[:2])
	}
}

func TestARowIsReachedOverASocketItDialsAndAPortItListensOnAndBindsLate(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{"cart.dials": cart, "cart.listens": cart, "cart.lazy": cart, "cart.fake": cart})
	owner := nytetest.New(t).Owner()

	for _, name := range []string{"dials", "listens", "lazy"} {
		got := owner.Call("debug.launch", params{"folder": dir, "kind": "program", "path": "cart." + name, "breakpoints": []params{{"path": "cart." + name, "line": 6}}}).Decode[outcome]("")
		differ(t, "the stop of "+name, place(got.Session.Stop), "cart."+name+":6 in add on breakpoint")
		differ(t, "the breakpoints of "+name, got.Session.Breakpoints, []debug.Breakpoint{{Path: "cart." + name, Line: 6, Bound: true}})
		if got.Answer.State != code.Complete || got.Answer.Provider != name {
			t.Errorf("the answer of %s is %+v, want complete", name, got.Answer)
		}
	}

	// A test is launched with the words its row has for selecting by name.
	only := owner.Call("debug.launch", params{"folder": dir, "kind": "test", "path": "cart.fake", "run": "Total", "args": []string{"-v"}, "breakpoints": []params{{"path": "cart.fake", "line": 2}}}).Decode[outcome]("")
	differ(t, "the arguments of a test", local(t, only.Session.Stop, "args"), "--only Total -v")
}

func TestWhatAFolderDeclaresForAnAdapterIsUsedOnceTheFolderIsTrusted(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{
		"cart.fake":       "set a 1\nset a 2\n",
		".nyte/code.json": `{"version": 1, "adapters": {"fake": {"wrap": ["/usr/bin/env", "WRAPPED={folder}"], "env": {"DECLARED": "in {folder}"}, "launch": {"args": ["--declared"]}}}}`,
	})
	owner := nytetest.New(t).Owner()
	launch := func() outcome {
		return owner.Call("debug.launch", params{
			"folder": dir, "kind": "program", "path": "cart.fake", "args": []string{"mine"},
			"breakpoints": []params{{"path": "cart.fake", "line": 2}}, "evaluate": []string{"$WRAPPED", "$DECLARED"},
		}).Decode[outcome]("")
	}

	before := launch()
	differ(t, "what is said of the declaration", before.Answer.Declared, ".nyte/code.json declares how fake starts, not used: the folder is not trusted")
	differ(t, "the arguments without it", local(t, before.Session.Stop, "args"), "mine")
	differ(t, "its variables without it", before.Values, []debug.Value{{Expression: "$WRAPPED", Error: "no variable $WRAPPED"}, {Expression: "$DECLARED", Error: "no variable $DECLARED"}})

	owner.Call("workspace.trust", params{"folder": dir, "trusted": true}).AssertOK()
	after := launch()
	differ(t, "the arguments the declaration launches with", local(t, after.Session.Stop, "args"), "--declared")
	differ(t, "the variables of the words before its command, and its own", after.Values, []debug.Value{{Expression: "$WRAPPED", Type: "string", Value: dir}, {Expression: "$DECLARED", Type: "string", Value: "in " + dir}})
	if after.Answer.Declared != "" || after.Answer.State != code.Complete {
		t.Errorf("the answer is %+v, want complete, with nothing left out", after.Answer)
	}
}

func TestOutputAndValuesAreBoundedAndSayWhatWasCut(t *testing.T) {
	t.Parallel()
	var program strings.Builder
	for i := range 40 {
		fmt.Fprintf(&program, "set v%d %s\n", i, strings.Repeat("é", 100))
	}
	for i := range 100 {
		fmt.Fprintf(&program, "print line %d %s\n", i, strings.Repeat("o", 40))
	}
	program.WriteString("set last 1\n")
	dir := tree(t, map[string]string{"big.fake": program.String()})
	owner := nytetest.New(t).Owner()

	got := owner.Call("debug.launch", params{"folder": dir, "kind": "program", "path": "big.fake", "keep": true, "breakpoints": []params{{"path": "big.fake", "line": 141}}, "evaluate": []string{"v0"}}).Decode[outcome]("")
	at := got.Session.Stop
	if len(at.Locals) != 20 || at.LocalsCut != 21 {
		t.Errorf("the stop lists %d locals and counts %d more, want 20 of the 41", len(at.Locals), at.LocalsCut)
	}
	differ(t, "a value of a stop", at.Locals[1], debug.Variable{Name: "v0", Type: "string", Value: strings.Repeat("é", 60), Cut: 80})
	differ(t, "a value that was asked for", got.Values[0], debug.Value{Expression: "v0", Type: "string", Value: strings.Repeat("é", 100)})
	if out := got.Session.Output; len(out) > 2100 || !strings.HasPrefix(out, "line 0 ") || !strings.HasSuffix(out, "line 99 "+strings.Repeat("o", 40)+"\n") || !strings.Contains(out, "bytes cut …]") {
		t.Errorf("the output is %d bytes: %q; want its beginning, its end and how much was cut between", len(out), out)
	}
	short := owner.Call("debug.evaluate", params{"session": got.Session.ID, "expressions": []string{"v0"}, "length": 9}).Decode[outcome]("")
	differ(t, "a value cut where asked", short.Values[0], debug.Value{Expression: "v0", Type: "string", Value: "éééé", Cut: 192})
	owner.Call("debug.stop", params{"session": got.Session.ID}).AssertOK()
}
