package debug_test

import (
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/modules/code"
	"github.com/interfaces-lab/nyte/server/modules/debug"
)

// touch makes a file a program of the fake's waits for.
func touch(t *testing.T, dir, name string) {
	t.Helper()
	if err := os.WriteFile(filepath.Join(dir, name), nil, 0o644); err != nil {
		t.Fatal(err)
	}
}

func threads(t *testing.T, owner *nytetest.Client, id string) []string {
	t.Helper()
	said := []string{}
	for _, thread := range owner.Call("debug.threads", params{"session": id}).Decode[[]debug.Thread]("threads") {
		row := string(thread.Status)
		if thread.Current {
			row = "current " + row
		}
		if len(thread.Frames) > 0 {
			row += " at " + thread.Frames[0].Path
		}
		said = append(said, strings.TrimSpace(row+" "+thread.Reason))
	}
	return said
}

func TestAProgramInSeveralPartsIsOneSessionWhoseStopIsTheFirstThreadsAndTheOthersWaitTheirTurn(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{
		"app.parts": "part one.parts\npart two.parts\nuntil done\nprint all over\nexit 4\n",
		"one.parts": "set a 1,1\nfork\nset a 2,2\nset a 3,3\nprint one is over\n",
		"two.parts": "until two\nset b 7,7\nfork\nset b 8,8\nprint two is over\n",
	})
	owner := nytetest.New(t).Owner()
	call := func(method string, with params) outcome {
		t.Helper()
		return owner.Call(method, with).Decode[outcome]("")
	}

	first := call("debug.launch", params{"folder": dir, "kind": "program", "path": "app.parts", "keep": true, "breakpoints": []params{{"path": "one.parts", "line": 3}, {"path": "two.parts", "line": 4}}})
	id := first.Session.ID
	differ(t, "the first stop", place(first.Session.Stop), "one.parts:3 in main on breakpoint")
	differ(t, "the part it is in", first.Session.Stop.Child, "one.parts")
	differ(t, "the breakpoints, each bound in the parts that have its file", first.Session.Breakpoints, []debug.Breakpoint{{Path: "one.parts", Line: 3, Bound: true}, {Path: "two.parts", Line: 4, Bound: true}})
	one := first.Session.Stop.Thread

	// Another part stops: it waits, and the stop says how many do.
	following := owner.Watch("debug.watch", params{"session": id})
	touch(t, dir, "two")
	waits := until(following, func(s debug.Session) bool { return s.Stop != nil && s.Stop.Waiting == 1 })
	differ(t, "the stop when another part stops", place(waits.Stop), "one.parts:3 in main on breakpoint")
	differ(t, "the threads", threads(t, owner, id), []string{"current stopped at one.parts breakpoint", "stopped at two.parts breakpoint", "running"})

	// A step is its own thread's, whatever waits.
	stepped := call("debug.next", params{"session": id, "evaluate": []string{"a"}})
	differ(t, "after a step", []string{place(stepped.Session.Stop), stepped.Values[0].Value}, []string{"one.parts:4 in main on step", "2,2"})

	// The other can be asked while it waits, and each has its own refs.
	listed := owner.Call("debug.threads", params{"session": id}).Decode[[]debug.Thread]("threads")
	two := listed[1].ID
	if one == two {
		t.Errorf("two threads have the ID %d", one)
	}
	other := call("debug.evaluate", params{"session": id, "thread": two, "expressions": []string{"b"}})
	differ(t, "a value in the thread that waits", other.Values, []debug.Value{{Expression: "b", Type: "string", Value: "7,7"}})
	inside := func(thread int, name string) string {
		t.Helper()
		variables := owner.Call("debug.variables", params{"session": id, "thread": thread}).Decode[[]debug.Variable]("variables")
		at := slices.IndexFunc(variables, func(v debug.Variable) bool { return v.Name == name })
		return owner.Call("debug.variables", params{"session": id, "ref": variables[at].Ref}).Decode[[]debug.Variable]("variables")[0].Value
	}
	differ(t, "what is inside a variable of each", []string{inside(one, "a"), inside(two, "b")}, []string{"2", "7"})
	stack := owner.Call("debug.stack", params{"session": id, "thread": two}).Decode[[]debug.Frame]("frames")
	differ(t, "the stack of the thread that waits", stack[0], debug.Frame{Function: "main", Path: "two.parts", Line: 4})
	running := listed[2].ID
	owner.Call("debug.stack", params{"session": id, "thread": running}).AssertCode(api.CodeConflict)
	owner.Call("debug.stack", params{"session": id, "thread": 99}).AssertCode(api.CodeNotFound)

	// Continuing goes to the next that waits, and the part that runs on ends.
	next := call("debug.continue", params{"session": id})
	differ(t, "after continuing", place(next.Session.Stop), "two.parts:4 in main on breakpoint")
	children := []string{local(t, next.Session.Stop, "child")}

	// The session ends only when its first part says so.
	touch(t, dir, "done")
	end := call("debug.continue", params{"session": id})
	if s := end.Session; s.Status != debug.Ended || s.End.Why != debug.Exited || *s.End.Code != 4 || end.Answer.State != code.Complete {
		t.Errorf("the program left the session %s, ended %+v, with the answer %+v; want it exited with 4", s.Status, s.End, end.Answer)
	}
	gone(t, append(children, local(t, first.Session.Stop, "adapter"), local(t, stepped.Session.Stop, "child"))...)
	last := until(following, func(s debug.Session) bool { return s.Status == debug.Ended }).Output
	if !strings.Contains(last, "two is over\n") || !strings.HasSuffix(last, "all over\n") && !strings.HasPrefix(last, "all over\n") {
		t.Errorf("the last output is %q, want what both parts printed", last)
	}
}

func TestAThreadThatWaitsCanBeMovedInPlaceOfTheOneAtTheStop(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{
		"app.parts": "part one.parts\npart two.parts\nuntil done\n",
		"one.parts": "set a 1\nset a 2\nset a 3\n", "two.parts": "until two\nset b 1\nset b 2\nset b 3\n",
	})
	owner := nytetest.New(t).Owner()
	call := func(method string, with params) *debug.Stop {
		t.Helper()
		return owner.Call(method, with).Decode[outcome]("").Session.Stop
	}
	first := owner.Call("debug.launch", params{"folder": dir, "kind": "program", "path": "app.parts", "keep": true, "breakpoints": []params{{"path": "one.parts", "line": 2}, {"path": "two.parts", "line": 2}}}).Decode[outcome]("").Session
	following := owner.Watch("debug.watch", params{"session": first.ID})
	touch(t, dir, "two")
	until(following, func(s debug.Session) bool { return s.Stop != nil && s.Stop.Waiting == 1 })
	two := owner.Call("debug.threads", params{"session": first.ID}).Decode[[]debug.Thread]("threads")[1].ID

	moved := call("debug.next", params{"session": first.ID, "thread": two})
	differ(t, "the step of the thread that waited", []any{place(moved), moved.Waiting}, []any{"two.parts:3 in main on step", 1})
	back := call("debug.continue", params{"session": first.ID})
	differ(t, "the one that was at the stop is next", []any{place(back), back.Waiting}, []any{"one.parts:2 in main on breakpoint", 0})
	owner.Call("debug.stop", params{"session": first.ID}).AssertOK()
	gone(t, local(t, first.Stop, "adapter"))
}

func TestAPartThatBreaksOffIsNamedAndTheRestOfTheProgramIsStillDebugged(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{
		"app.parts":   "part drops.parts\npart two.parts\nuntil done\nexit 0\n",
		"drops.parts": "set a 1\nset a 2\ndrop\n", "two.parts": "until two\nset b 1\nset b 2\n",
		"crash.parts": "fork\npart falls.parts\nuntil never\n", "falls.parts": "fork\nset a 1\ncrash\n",
	})
	owner := nytetest.New(t).Owner()

	at := owner.Call("debug.launch", params{"folder": dir, "kind": "program", "path": "app.parts", "keep": true, "breakpoints": []params{{"path": "drops.parts", "line": 2}, {"path": "two.parts", "line": 3}}}).Decode[outcome]("")
	differ(t, "the stop", place(at.Session.Stop), "drops.parts:2 in main on breakpoint")
	touch(t, dir, "two")
	after := owner.Call("debug.continue", params{"session": at.Session.ID}).Decode[outcome]("")
	differ(t, "the stop of the part that is left", place(after.Session.Stop), "two.parts:3 in main on breakpoint")
	differ(t, "what is said of the one that broke off", unchecked(after.Answer), []string{"drops.parts (its debug session broke off before it said that it ended)"})
	differ(t, "the threads left", threads(t, owner, at.Session.ID), []string{"current stopped at two.parts breakpoint", "running"})
	touch(t, dir, "done")
	end := owner.Call("debug.continue", params{"session": at.Session.ID}).Decode[outcome]("")
	if end.Session.Status != debug.Ended || end.Session.End.Why != debug.Exited || end.Answer.State != code.Complete {
		t.Errorf("the program left the session %+v with the answer %+v, want it exited, complete", end.Session, end.Answer)
	}

	// The adapter itself falls over: every part goes, and what each started.
	fell := owner.Call("debug.launch", params{"folder": dir, "kind": "program", "path": "crash.parts", "keep": true, "breakpoints": []params{{"path": "falls.parts", "line": 2}}}).Decode[outcome]("")
	pids := []string{local(t, fell.Session.Stop, "adapter"), local(t, fell.Session.Stop, "child")}
	dead := owner.Call("debug.continue", params{"session": fell.Session.ID}).Decode[outcome]("")
	differ(t, "why", dead.Answer.Reason, "parts exited; it said: the fake fell over")
	gone(t, pids...)
	differ(t, "the sessions left", sessions(t, owner, nil), []string{})
}

func TestAPartThatWillNotListItsThreadsIsNamed(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{
		"app.parts": "part shy.parts\nuntil shy\npart one.parts\nuntil done\n",
		"shy.parts": "refuse threads\nprint shy\nuntil done\n", "one.parts": "set a 1\n",
	})
	owner := nytetest.New(t).Owner()
	zero := 0
	id := owner.Call("debug.launch", params{"folder": dir, "kind": "program", "path": "app.parts", "wait": zero, "breakpoints": []params{{"path": "one.parts", "line": 1}}}).Decode[outcome]("").Session.ID
	until(owner.Watch("debug.watch", params{"session": id}), func(s debug.Session) bool { return s.Output == "shy\n" })
	touch(t, dir, "shy")
	stops(owner, id)

	answer := owner.Call("debug.threads", params{"session": id}).Decode[code.Answer]("answer")
	differ(t, "the answer", []any{answer.State, unchecked(answer)}, []any{code.Partial, []string{"shy.parts (its threads were not listed: parts refused threads: not now)"}})
}

func TestACallToAPartThatBreaksOffIsAnsweredWhileTheProgramRunsOn(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{
		"app.parts": "part drops.parts\nuntil done\nexit 0\n", "drops.parts": "drop setVariable\nset a 1\nset a 2\n",
	})
	owner := nytetest.New(t).Owner()
	id := owner.Call("debug.launch", params{"folder": dir, "kind": "program", "path": "app.parts", "keep": true, "breakpoints": []params{{"path": "drops.parts", "line": 3}}}).Decode[outcome]("").Session.ID

	owner.Call("debug.set", params{"session": id, "name": "a", "value": "5"}).AssertCode(api.CodeConflict)
	if at := owner.Call("debug.list", nil).Decode[[]debug.Session]("sessions"); len(at) != 1 || at[0].ID != id {
		t.Errorf("the sessions are %+v, want the one whose other part runs on", at)
	}
}

func TestAChoiceOfExceptionsTheAdapterWasGoneForIsNotAnsweredAsMade(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{"cart.fake": "drop setExceptionBreakpoints\nset a 1\n"})
	owner := nytetest.New(t).Owner()
	id := owner.Call("debug.launch", params{"folder": dir, "kind": "program", "path": "cart.fake", "keep": true, "breakpoints": []params{{"path": "cart.fake", "line": 2}}}).Decode[outcome]("").Session.ID
	owner.Call("debug.exceptions", params{"session": id, "stops": []string{"all"}}).AssertCode(api.CodeEnded)
}

func TestAThreadThatGoesOnUnaskedOrIsGoneIsNoLongerAtAStop(t *testing.T) {
	t.Parallel()
	const told = "print told\nuntil done\n"
	for name, tc := range map[string]struct {
		before, after, stop string
		threads             []string
	}{
		"the one at the stop goes on":                    {`tell stopped {"reason": "step", "threadId": 7}`, `tell continued {"threadId": 7, "allThreadsContinued": false}`, "none", nil},
		"all go on":                                      {`tell stopped {"reason": "step", "threadId": 7}`, `tell continued {"threadId": 8}`, "none", nil},
		"all go on from a stop of no thread":             {`tell stopped {"reason": "step", "allThreadsStopped": true}`, `tell continued {"threadId": 7}`, "none", nil},
		"it stops again at once":                         {`tell stopped {"reason": "step", "threadId": 7}`, "tell continued {\"threadId\": 7}\ntell stopped {\"reason\": \"breakpoint\", \"threadId\": 7}", "7 on breakpoint, 0 wait", []string{"current stopped at app.fake breakpoint", "running"}},
		"another goes on":                                {`tell stopped {"reason": "step", "threadId": 7}`, `tell continued {"threadId": 8, "allThreadsContinued": false}`, "7 on step, 0 wait", []string{"current stopped at app.fake step", "running"}},
		"another goes on from a stop of all":             {`tell stopped {"reason": "step", "threadId": 7, "allThreadsStopped": true}`, `tell continued {"threadId": 8, "allThreadsContinued": false}`, "7 on step, 0 wait", []string{"current stopped at app.fake step", "running"}},
		"the one at the stop goes on from a stop of all": {`tell stopped {"reason": "step", "threadId": 7, "allThreadsStopped": true}`, `tell continued {"threadId": 7, "allThreadsContinued": false}`, "8 on pause, 0 wait", []string{"current stopped at app.fake pause", "running"}},
		"it goes on while its stop is read":              {"hold threads late\ntell stopped {\"reason\": \"step\"}\nuntil late.asked", "tell continued {\"threadId\": 7}\ntell stopped {\"reason\": \"breakpoint\", \"threadId\": 7}", "7 on breakpoint, 0 wait", nil},
		"it stops again while its stop is read":          {"hold threads late\ntell stopped {\"reason\": \"step\"}\nuntil late.asked", `tell stopped {"reason": "breakpoint"}`, "7 on breakpoint, 0 wait", nil},
		"one that waits exits":                           {"tell stopped {\"reason\": \"step\", \"threadId\": 7}\ntell stopped {\"reason\": \"breakpoint\", \"threadId\": 8}", `tell thread {"reason": "exited", "threadId": 8}`, "7 on step, 0 wait", nil},
		"the one at the stop exits":                      {"tell stopped {\"reason\": \"step\", \"threadId\": 7}\ntell stopped {\"reason\": \"breakpoint\", \"threadId\": 8}", `tell thread {"reason": "exited", "threadId": 7}`, "8 on breakpoint, 0 wait", nil},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			program := `answer threads {"threads": [{"id": 7, "name": "main"}, {"id": 8, "name": "worker"}]}` + "\n" + tc.before + "\nuntil shown\n" + tc.after + "\n" + told
			if strings.HasPrefix(tc.before, "hold") {
				program = tc.before + "\n" + tc.after + "\n" + told
			}
			dir := tree(t, map[string]string{"app.fake": program})
			owner := nytetest.New(t).Owner()
			id := owner.Call("debug.launch", params{"folder": dir, "kind": "program", "path": "app.fake", "anyway": true, "wait": new(int)}).Decode[outcome]("").Session.ID
			is := func(passes func(debug.Session) bool) {
				until(owner.Watch("debug.watch", params{"session": id}), passes)
			}
			is(func(s debug.Session) bool { return s.Status == debug.Stopped || strings.Contains(s.Output, "told") })
			touch(t, dir, "shown")
			is(func(s debug.Session) bool { return strings.Contains(s.Output, "told") })
			touch(t, dir, "late")
			is(func(s debug.Session) bool {
				at := "none"
				if s.Stop != nil {
					at = fmt.Sprintf("%d on %s, %d wait", s.Stop.Thread, s.Stop.Reason, s.Stop.Waiting)
				}
				return at == tc.stop
			})
			if tc.threads != nil {
				differ(t, "the threads", threads(t, owner, id), tc.threads)
			}
		})
	}
}

func TestACallWhoseStopIsOverMeanwhileSaysSo(t *testing.T) {
	t.Parallel()
	program := func(held string) string {
		return "set a 1\nhold " + held + " asked\ntell stopped {\"reason\": \"step\", \"threadId\": 7}\nuntil asked.asked\ntell continued {\"threadId\": 7}\nprint told\nuntil done\n"
	}
	dir := tree(t, map[string]string{"asks/app.fake": program("evaluate"), "moves/app.fake": program("setBreakpoints")})
	owner := nytetest.New(t).Owner()
	told := func(s debug.Session) bool { return strings.Contains(s.Output, "told") }

	launched := owner.Watch("debug.launch", params{"folder": dir, "kind": "program", "path": "asks/app.fake", "keep": true, "evaluate": []string{"a"}})
	until(started(t, owner), told)
	touch(t, dir, "asks/asked")
	got := launched.End().Decode[outcome]("")
	differ(t, "the answer", []any{got.Session.Status, got.Answer.State, unchecked(got.Answer)}, []any{debug.Running, code.Partial, []string{"the program (went on by itself from where it stopped)"}})
	owner.Call("debug.stop", params{"session": got.Session.ID}).AssertOK()

	id := owner.Call("debug.launch", params{"folder": dir, "kind": "program", "path": "moves/app.fake", "keep": true}).Decode[outcome]("").Session.ID
	moved := owner.Watch("debug.continue", params{"session": id, "to": params{"path": "moves/app.fake", "line": 1}})
	until(owner.Watch("debug.watch", params{"session": id}), told)
	touch(t, dir, "moves/asked")
	moved.End().AssertCode(api.CodeConflict)
}

func TestAStepWhoseThreadExitsEndsAtTheNextStop(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{"app.fake": "set a 1\ntell stopped {\"reason\": \"breakpoint\", \"threadId\": 8}\ntell thread {\"reason\": \"exited\", \"threadId\": 7}\nuntil done\n"})
	owner := nytetest.New(t).Owner()
	id := owner.Call("debug.launch", params{"folder": dir, "kind": "program", "path": "app.fake", "keep": true, "breakpoints": []params{{"path": "app.fake", "line": 1}}}).Decode[outcome]("").Session.ID
	at := owner.Call("debug.step_out", params{"session": id, "wait": 5}).Decode[outcome]("").Session.Stop
	if at == nil || at.Thread != 8 {
		t.Errorf("the step ended at %+v, want the stop of thread 8, since the step's own is gone", at)
	}
}

func TestTheFirstPartToStopAnswersAPauseAndTheOthersAreLetGoOn(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{
		"app.parts": "part one.parts\npart two.parts\nuntil done\n",
		"one.parts": "print up\nwait\nprint on\n", "two.parts": "print up\nwait\nprint on\n",
	})
	owner := nytetest.New(t).Owner()
	zero := 0
	id := owner.Call("debug.launch", params{"folder": dir, "kind": "program", "path": "app.parts", "wait": zero}).Decode[outcome]("").Session.ID
	following := owner.Watch("debug.watch", params{"session": id})
	until(following, func(s debug.Session) bool { return s.Output == "up\nup\n" })

	paused := owner.Call("debug.pause", params{"session": id}).Decode[outcome]("").Session.Stop
	if paused == nil || paused.Reason != "pause" || !strings.HasSuffix(paused.Path, ".parts") || paused.Line != 3 {
		t.Fatalf("the pause answered %s, want one of the parts", place(paused))
	}
	// The other was let go, so continuing has nothing else to stop at.
	touch(t, dir, "done")
	end := owner.Call("debug.continue", params{"session": id}).Decode[outcome]("")
	if s := end.Session; s.Status != debug.Ended || s.End.Why != debug.Exited {
		t.Errorf("continuing left the session %s at %s, want the program run to its end", s.Status, place(s.Stop))
	}
}

func TestALogpointThatTheProgramPrintsIsFoundByItsMarksAndTheExitCodeInItsFile(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{"cart.marks": cart + "", "fails.marks": "print before\nexit 3\n"})
	owner := nytetest.New(t).Owner()

	got := owner.Call("debug.launch", params{"folder": dir, "kind": "program", "path": "cart.marks", "breakpoints": []params{
		{"path": "cart.marks", "line": 4, "log": "price={price} total={total}"}, {"path": "cart.marks", "line": 6, "log": "price={price}"},
	}}).Decode[outcome]("")
	differ(t, "the hits", got.Session.Logged, []debug.Hit{{Path: "cart.marks", Line: 4, Text: "price=450 total=0"}, {Path: "cart.marks", Line: 6, Text: "price=1200"}})
	differ(t, "the program's own output", got.Session.Output, "before before total 1950\n")

	failed := owner.Call("debug.launch", params{"folder": dir, "kind": "program", "path": "fails.marks"}).Decode[outcome]("").Session
	if failed.End == nil || failed.End.Why != debug.Exited || failed.End.Code == nil || *failed.End.Code != 3 {
		t.Errorf("the session ended %+v, want the exit code 3", failed.End)
	}
}

func TestAClientThatFollowsGetsWhatIsPrintedInPiecesAndOneThatJoinsLateAllOfIt(t *testing.T) {
	t.Parallel()
	for _, kind := range []string{"fake", "parts"} {
		t.Run(kind, func(t *testing.T) {
			t.Parallel()
			program := "print one\nset a 1\nprint two\nset a 2\nuntil go\nprint three é\nexit 0\n"
			files := map[string]string{"app." + kind: program}
			file := "app." + kind
			if kind == "parts" {
				files, file = map[string]string{"app.parts": "part kid.parts\n", "kid.parts": program}, "kid.parts"
			}
			dir := tree(t, files)
			owner := nytetest.New(t).Owner()
			id := owner.Call("debug.launch", params{"folder": dir, "kind": "program", "path": "app." + kind, "keep": true, "breakpoints": []params{
				{"path": file, "line": 2}, {"path": file, "line": 4, "log": "a={a}"},
			}}).Decode[outcome]("").Session.ID
			// text puts the pieces of a stream together, each where the last
			// one ended, up to the event that passes.
			text := func(from int, following *nytetest.Stream, passes func(debug.Session) bool) (string, int, []debug.Hit, debug.Session) {
				t.Helper()
				var (
					all  strings.Builder
					hits []debug.Hit
				)
				last := until(following, func(s debug.Session) bool {
					if s.Printed == nil || s.Printed.From != from || s.Printed.Next != from+len(s.Printed.Text) || s.Output != "" {
						t.Fatalf("an event has printed %+v and output %q, want a piece from %d", s.Printed, s.Output, from)
					}
					_, _ = all.WriteString(s.Printed.Text)
					from, hits = s.Printed.Next, append(hits, s.Logged...)
					return passes(s)
				})
				return all.String(), from, hits, last
			}
			zero := 0
			early := owner.Watch("debug.watch", params{"session": id, "printed": zero})
			began, at, _, _ := text(0, early, func(s debug.Session) bool { return s.Status == debug.Stopped })
			differ(t, "what the first event has", began, "one\n")
			owner.Watch("debug.continue", params{"session": id, "wait": 60})
			more, at, hits, _ := text(at, early, func(s debug.Session) bool { return len(s.Logged) > 0 })
			differ(t, "what came next", more, "two\n")
			differ(t, "the hits in it", hits, []debug.Hit{{Path: file, Line: 4, Text: "a=1"}})

			// The output since the last stop has not the first line, and a
			// client that joins now gets it all the same.
			late := owner.Watch("debug.watch", params{"session": id, "printed": zero})
			resumed := owner.Watch("debug.watch", params{"session": id, "printed": 4})
			// Each follows once its first event is there. Until then the
			// program must not end, since a watch of one that has is refused.
			joined := func(debug.Session) bool { return true }
			whole, place, hits, _ := text(0, late, joined)
			differ(t, "what one that joins late has", whole, "one\ntwo\n")
			differ(t, "its hits", hits, []debug.Hit{{Path: file, Line: 4, Text: "a=1"}})
			again, back, _, _ := text(4, resumed, joined)
			differ(t, "what one that comes back has", again, "two\n")

			touch(t, dir, "go")
			ended := func(s debug.Session) bool { return s.Status == debug.Ended }
			whole, _, hits, last := text(place, late, ended)
			differ(t, "what the late one has last", whole, "three é\n")
			differ(t, "its hits since", len(hits), 0)
			if last.End == nil || last.End.Why != debug.Exited {
				t.Errorf("its last event is %+v, want the program's end", last)
			}
			rest, _, _, _ := text(at, early, ended)
			differ(t, "what the first one has last", rest, "three é\n")
			again, _, _, _ = text(back, resumed, ended)
			differ(t, "what the one that came back has last", again, "three é\n")
		})
	}
}

func TestTheExceptionsToStopAtAreChosenAtTheLaunchAndWhileTheProgramRuns(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{
		"app.fake": "set a 1\nthrow caught\nset a 2\nthrow again\nset a 3\n", "plain.marks": "throw caught\nset a 1\npanic late\n",
		"app.parts": "part kid.parts\nuntil done\n", "kid.parts": "set a 1\nthrow in a part\nset a 2\n",
	})
	owner := nytetest.New(t).Owner()
	launch := func(with params) outcome {
		t.Helper()
		with["folder"], with["kind"], with["keep"] = dir, "program", true
		return owner.Call("debug.launch", with).Decode[outcome]("")
	}
	exceptions := func(id string, with params) ([]debug.Exceptions, code.Answer) {
		t.Helper()
		with["session"] = id
		got := owner.Call("debug.exceptions", with)
		return got.Decode[[]debug.Exceptions]("exceptions"), got.Decode[code.Answer]("answer")
	}

	all := launch(params{"path": "app.fake", "stops": []string{"all"}})
	differ(t, "the stop at one that is caught", []string{place(all.Session.Stop), all.Session.Stop.Message}, []string{"app.fake:2 in main on exception", "panic: caught"})
	listed, _ := exceptions(all.Session.ID, params{})
	differ(t, "the exceptions there are", listed, []debug.Exceptions{{Filter: "uncaught"}, {Filter: "all", Stops: true}})
	_, unknown := exceptions(all.Session.ID, params{"stops": []string{"some"}})
	if unknown.State != code.Unavailable || unknown.Reason != "fake has no exceptions some to stop at: it has uncaught, all; nothing was changed" {
		t.Errorf("a filter the adapter has not is answered %+v", unknown)
	}
	listed, _ = exceptions(all.Session.ID, params{"stops": []string{}})
	differ(t, "the exceptions after none were asked for", listed, []debug.Exceptions{{Filter: "uncaught"}, {Filter: "all"}})
	if end := owner.Call("debug.continue", params{"session": all.Session.ID}).Decode[outcome]("").Session; end.Status != debug.Ended {
		t.Errorf("the program stopped at %s, want it run to its end", place(end.Stop))
	}
	refused := launch(params{"path": "app.fake", "stops": []string{"some"}})
	differ(t, "a launch with a filter there is not", refused.Answer.Reason, "fake has no exceptions some to stop at: it has uncaught, all")

	// Every part has them.
	part := launch(params{"path": "app.parts", "stops": []string{"all"}})
	differ(t, "the stop in a part", place(part.Session.Stop), "kid.parts:2 in main on exception")
	owner.Call("debug.stop", params{"session": part.Session.ID}).AssertOK()
}

func TestAVariableIsSetAndTheStopHasItsNewValue(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{"cart.fake": cart, "cart.plain": cart})
	owner := nytetest.New(t).Owner()
	launch := func(file string) string {
		t.Helper()
		return owner.Call("debug.launch", params{"folder": dir, "kind": "program", "path": file, "keep": true, "breakpoints": []params{{"path": file, "line": 6}}}).Decode[outcome]("").Session.ID
	}

	id := launch("cart.fake")
	set := owner.Call("debug.set", params{"session": id, "name": "price", "value": "5"}).Decode[outcome]("")
	differ(t, "what was set", set.Values, []debug.Value{{Expression: "price", Type: "string", Value: "5"}})
	differ(t, "the stop's own", local(t, set.Session.Stop, "price"), "5")
	owner.Call("debug.set", params{"session": id, "name": "nothing", "value": "5"}).AssertCode(api.CodeNotFound)

	plain := owner.Call("debug.set", params{"session": launch("cart.plain"), "name": "price", "value": "5"}).Decode[outcome]("")
	if plain.Answer.State != code.Unavailable || plain.Answer.Reason != "plain does not offer to set a variable" || local(t, plain.Session.Stop, "price") != "1200" {
		t.Errorf("an adapter without it answered %+v, want unavailable", plain.Answer)
	}
}

func TestABreakpointChangedWhileTheProgramIsLaunchedOrRunsIsSetInEveryPart(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{
		"app.fake": "# slow: built\nset a 1\nset a 2\n", "initialize": "hold greeted",
		"app.parts": "part kid.parts\nuntil never\n", "kid.parts": "print up\nuntil go\nset a 1\nset a 2\n",
	})
	owner := nytetest.New(t).Owner()
	zero := 0

	id := owner.Call("debug.launch", params{"folder": dir, "kind": "program", "path": "app.fake", "wait": zero, "breakpoints": []params{{"path": "app.fake", "line": 2}}}).Decode[outcome]("").Session.ID
	awaits(filepath.Join(dir, "greeted.asked"))
	early := owner.Call("debug.breakpoint", params{"session": id, "path": "app.fake", "line": 3, "condition": "a == 1"}).Decode[outcome]("")
	if early.Session.Status != debug.Starting || len(early.Session.Breakpoints) != 2 || early.Answer.State != code.Complete {
		t.Errorf("a breakpoint set while the program is launched is answered %+v with %+v, want it taken", early.Answer, early.Session.Breakpoints)
	}
	touch(t, dir, "greeted")
	owner.Call("debug.breakpoint", params{"session": id, "path": "app.fake", "line": 2, "remove": true}).AssertOK()
	touch(t, dir, "built")
	differ(t, "the stop", place(stops(owner, id)), "app.fake:3 in main on breakpoint")

	id = owner.Call("debug.launch", params{"folder": dir, "kind": "program", "path": "app.parts", "wait": zero}).Decode[outcome]("").Session.ID
	until(owner.Watch("debug.watch", params{"session": id}), func(s debug.Session) bool { return s.Output == "up\n" })
	set := owner.Call("debug.breakpoint", params{"session": id, "path": "kid.parts", "line": 4}).Decode[outcome]("")
	differ(t, "a breakpoint set while the part runs", set.Session.Breakpoints, []debug.Breakpoint{{Path: "kid.parts", Line: 4, Bound: true}})
	touch(t, dir, "go")
	differ(t, "the stop in the part", place(stops(owner, id)), "kid.parts:4 in main on breakpoint")
	owner.Call("debug.stop", params{"session": id}).AssertOK()
}

func TestAnEditorsBreakpointsGoWithTheLaunchAndTheProgramRunsThoughNoneBind(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{"app.fake": strings.Repeat("set a 1\n", 300), "other.go": "package other\n"})
	owner := nytetest.New(t).Owner()

	many := []params{{"path": "other.go", "line": 1000}}
	for line := 1; line <= 300; line++ {
		many = append(many, params{"path": "app.fake", "line": line, "condition": "a == 9"})
	}
	all := owner.Call("debug.launch", params{"folder": dir, "kind": "program", "path": "app.fake", "breakpoints": many}).Decode[outcome]("")
	bound := 0
	for _, b := range all.Session.Breakpoints {
		if b.Bound {
			bound++
		}
	}
	if bound != 300 || len(all.Session.Breakpoints) != 301 || len(all.Answer.Unchecked) != 1 {
		t.Errorf("%d of %d breakpoints bound, and %v; want 300 of 301, and the one that did not named", bound, len(all.Session.Breakpoints), unchecked(all.Answer))
	}

	none := owner.Call("debug.launch", params{"folder": dir, "kind": "program", "path": "app.fake", "anyway": true, "breakpoints": many[:1]}).Decode[outcome]("")
	if none.Session.End == nil || none.Session.End.Why != debug.Exited || none.Answer.State != code.Partial {
		t.Errorf("the session ended %+v with the answer %+v, want the program run to its end all the same", none.Session.End, none.Answer)
	}
}

// settled waits until nothing of the sessions is left.
func settled(t *testing.T, owner *nytetest.Client) {
	t.Helper()
	for deadline := time.Now().Add(nytetest.Patience); len(sessions(t, owner, nil)) > 0; runtime.Gosched() {
		if time.Now().After(deadline) {
			t.Fatal("there are sessions left")
		}
	}
}
