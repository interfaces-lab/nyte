package debug_test

import (
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest/enginetest"
	"github.com/interfaces-lab/nyte/server/modules/debug"
)

func TestAChatIsToldWhatTheOwnerDidWithItsProgramBeforeItsNextCallDoesAnything(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{"cart.fake": cart, "waits.fake": "set a 1\nset a 2\nwait\nset a 3\n"})
	owner := nytetest.New(t).Owner()
	chat := nytetest.NewID("chat")
	owner.Call("chats.create", params{"id": chat, "folder": dir}).AssertOK()
	call := func(method string, with params) *nytetest.Result {
		t.Helper()
		return owner.Call(method, with)
	}
	told := func(got *nytetest.Result, want string) {
		t.Helper()
		if err := got.AssertCode(api.CodeConflict).Err(); err.Message != want {
			t.Errorf("the call is refused with %q, want %q", err.Message, want)
		}
	}
	at := func(got *nytetest.Result) string {
		t.Helper()
		stop := got.Decode[outcome]("").Session.Stop
		return place(stop)
	}

	kept := call("debug.launch", params{"folder": dir, "kind": "program", "path": "cart.fake", "keep": true, "chat": chat, "breakpoints": []params{{"path": "cart.fake", "line": 3}}}).Decode[outcome]("").Session
	id := kept.ID
	differ(t, "the number of the first stop", kept.Stop.Number, 1)

	// Two presses of a key are two calls about the same stop: one moves it.
	moved := call("debug.next", params{"session": id, "stop": 1})
	differ(t, "after the owner's step", at(moved), "cart.fake:4 in add on step")
	stale := "the program is not at its stop 1 any more: it is stopped now at cart.fake:4 in add on step. Nothing was done"
	told(call("debug.next", params{"session": id, "stop": 1}), stale)
	told(call("debug.variables", params{"session": id, "stop": 1}), stale)

	told(call("debug.evaluate", params{"session": id, "chat": chat, "expressions": []string{"total"}}), "the owner moved the program on since this chat's last call for it: it is stopped now at cart.fake:4 in add on step. Nothing was done; ask again to go on from there")
	differ(t, "the chat's step once it was told", at(call("debug.next", params{"session": id, "chat": chat})), "cart.fake:5 in add on step")
	differ(t, "the owner's step from there", at(call("debug.next", params{"session": id, "stop": 3})), "cart.fake:6 in add on step")
	call("debug.stop", params{"session": id}).AssertOK()
	if err := call("debug.next", params{"session": id, "chat": chat}).AssertCode(api.CodeEnded).Err(); !strings.Contains(err.Message, "the owner ended it") {
		t.Errorf("a call for the program the owner ended says %q", err.Message)
	}

	// A chat waits for a stop, and the owner's breakpoint and pause do not
	// wait for the chat. The chat's own answer has the pause.
	id = call("debug.launch", params{"folder": dir, "kind": "program", "path": "waits.fake", "keep": true, "chat": chat, "breakpoints": []params{{"path": "waits.fake", "line": 1}}}).Decode[outcome]("").Session.ID
	following := owner.Watch("debug.watch", params{"session": id})
	waiting := owner.Watch("debug.continue", params{"session": id, "chat": chat})
	until(following, func(s debug.Session) bool { return s.Status == debug.Running })
	differ(t, "the breakpoints the owner changed", len(call("debug.breakpoint", params{"session": id, "path": "waits.fake", "line": 4}).Decode[outcome]("").Session.Breakpoints), 2)
	paused := at(call("debug.pause", params{"session": id}))
	differ(t, "the stop the chat waited for", place(waiting.End().Decode[outcome]("").Session.Stop), paused)
	call("debug.stop", params{"session": id, "chat": chat}).AssertOK()
}

func TestAPlaceToRunToIsThereUntilTheProgramStopsAndTakesNoBreakpointWithIt(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{"cart.fake": "set a 1\nuntil go\nset a 2\nset a 3\n"})
	owner := nytetest.New(t).Owner()
	zero := 0

	first := owner.Call("debug.launch", params{"folder": dir, "kind": "program", "path": "cart.fake", "keep": true, "breakpoints": []params{{"path": "cart.fake", "line": 1}, {"path": "cart.fake", "line": 3, "condition": "a == 9"}}}).Decode[outcome]("").Session
	following := owner.Watch("debug.watch", params{"session": first.ID})
	// An editor does not wait: the place outlasts its call.
	owner.Call("debug.continue", params{"session": first.ID, "wait": zero, "to": params{"path": "cart.fake", "line": 3}}).AssertOK()
	running := until(following, func(s debug.Session) bool { return s.Status == debug.Running })
	differ(t, "the breakpoints while it runs there", running.Breakpoints, first.Breakpoints)
	touch(t, dir, "go")
	there := until(following, func(s debug.Session) bool { return s.Status == debug.Stopped })
	differ(t, "the stop", []any{place(there.Stop), there.Stop.Number}, []any{"cart.fake:3 in main on breakpoint", 2})
	differ(t, "the breakpoints after it", owner.Call("debug.pause", params{"session": first.ID}).Decode[outcome]("").Session.Breakpoints, first.Breakpoints)
	owner.Call("debug.stop", params{"session": first.ID}).AssertOK()
}

func TestAPlaceRunToIsGoneFromTheAdapterBeforeTheStopIsSeen(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{"cart.fake": "set a 1\nhold setBreakpoints told\nset a 2\n"})
	owner := nytetest.New(t).Owner()
	zero := 0

	id := owner.Call("debug.launch", params{"folder": dir, "kind": "program", "path": "cart.fake", "keep": true, "breakpoints": []params{{"path": "cart.fake", "line": 1}}}).Decode[outcome]("").Session.ID
	moved := owner.Watch("debug.continue", params{"session": id, "wait": zero, "to": params{"path": "cart.fake", "line": 3}})
	awaits(filepath.Join(dir, "told.asked"))
	differ(t, "the program while the adapter is told", owner.Call("debug.list", nil).Decode[[]debug.Session]("sessions")[0].Status, debug.Running)
	touch(t, dir, "told")
	moved.End().AssertOK()
	differ(t, "the stop", place(stops(owner, id)), "cart.fake:3 in main on breakpoint")
}

func TestAChatIsToldWhoseStopEndedItsProgram(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{"cart.fake": "hold disconnect left\nset a 1\n"})
	owner := nytetest.New(t).Owner()
	chat := nytetest.NewID("chat")
	owner.Call("chats.create", params{"id": chat, "folder": dir}).AssertOK()
	id := owner.Call("debug.launch", params{"folder": dir, "kind": "program", "path": "cart.fake", "keep": true, "chat": chat, "breakpoints": []params{{"path": "cart.fake", "line": 2}}}).Decode[outcome]("").Session.ID

	// The owner's stop comes while the chat's is ending the program.
	first := owner.Watch("debug.stop", params{"session": id, "chat": chat})
	awaits(filepath.Join(dir, "left.asked"))
	second := owner.Watch("debug.stop", params{"session": id})
	first.End().AssertOK()
	second.End().AssertOK()
	if err := owner.Call("debug.next", params{"session": id, "chat": chat}).AssertCode(api.CodeEnded).Err(); !strings.HasSuffix(err.Message, "has ended: it was stopped") {
		t.Errorf("the chat that stopped its program is told %q", err.Message)
	}
}

func TestAProgramTheOwnerHasOpenOutlastsItsChatsRunAndTheListSaysWhoseItIs(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{"cart.fake": cart})
	app := nytetest.New(t)
	owner := app.Owner()
	chat := nytetest.NewID("chat")
	owner.Call("chats.create", params{"id": chat, "folder": dir}).AssertOK()

	type list struct {
		Sessions []debug.Session `json:"sessions"`
	}
	listing := owner.Watch("debug.sessions", params{})
	listed := func(done func(list) bool) []debug.Session {
		t.Helper()
		return listing.Until(func(event *nytetest.JSON) bool { return done(event.Decode[list]("")) }).Decode[list]("").Sessions
	}
	differ(t, "the list at first", len(listed(func(list) bool { return true })), 0)

	launch := func() string {
		t.Helper()
		return owner.Call("debug.launch", params{"folder": dir, "kind": "program", "path": "cart.fake", "keep": true, "chat": chat, "breakpoints": []params{{"path": "cart.fake", "line": 6}}}).Decode[outcome]("").Session.ID
	}
	open := launch()
	stopped := listed(func(l list) bool { return len(l.Sessions) == 1 && l.Sessions[0].Status == debug.Stopped })[0]
	differ(t, "the session in the list", []any{stopped.ID, place(stopped.Stop), stopped.Chat.String()}, []any{open, "cart.fake:6 in add on breakpoint", chat})
	left := launch()
	following := owner.Watch("debug.watch", params{"session": open, "keep": true})
	until(following, func(s debug.Session) bool { return s.Status == debug.Stopped })

	owner.Call("chats.send", params{"chat": chat, "id": nytetest.NewID("entry"), "text": "go"}).AssertOK()
	run := enginetest.New(app).Claim()
	run.Reply("done")
	run.Finish()
	now := listed(func(l list) bool { return len(l.Sessions) == 1 })[0]
	differ(t, "the one the owner had open, which is the owner's now", []any{now.ID, now.Chat == nil, now.Status}, []any{open, true, debug.Stopped})
	owner.Call("debug.next", params{"session": left, "chat": chat}).AssertCode(api.CodeEnded)
	if err := owner.Call("debug.next", params{"session": open, "chat": chat}).AssertCode(api.CodeEnded).Err(); !strings.Contains(err.Message, "the owner, who has it open, keeps it") {
		t.Errorf("the chat's call for it says %q", err.Message)
	}
	differ(t, "the owner's step", place(owner.Call("debug.next", params{"session": open}).Decode[outcome]("").Session.Stop), "cart.fake:8 in add on step")
	owner.Call("debug.stop", params{"session": open}).AssertOK()
	differ(t, "the list at the end", len(listed(func(l list) bool { return len(l.Sessions) == 0 })), 0)
}

func TestASessionIsKeptWithNobodyThereForAsLongAsItsLaunchSaid(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{"cart.fake": cart})
	app := nytetest.New(t)
	owner := app.Owner()
	launch := params{"folder": dir, "kind": "program", "path": "cart.fake", "keep": true, "idle": 60, "breakpoints": []params{{"path": "cart.fake", "line": 6}}}

	id := owner.Call("debug.launch", launch).Decode[outcome]("").Session.ID
	following := owner.Watch("debug.watch", params{"session": id})
	until(following, func(s debug.Session) bool { return s.Status == debug.Stopped })
	app.Clock().Pass(2 * time.Minute)
	differ(t, "the sessions while one is followed", sessions(t, owner, nil), []string{id})
	following.Cancel()
	following.End()
	listing := owner.Watch("debug.sessions", params{})
	app.Clock().Pass(time.Minute)
	listing.Until(func(event *nytetest.JSON) bool {
		return len(event.Decode[struct {
			Sessions []debug.Session `json:"sessions"`
		}]("").Sessions) == 0
	})
	if err := owner.Call("debug.next", params{"session": id}).AssertCode(api.CodeEnded).Err(); !strings.Contains(err.Message, "nothing asked it anything for 1 minutes") {
		t.Errorf("a call for it says %q", err.Message)
	}
	launch["idle"] = 5
	owner.Call("debug.launch", launch).AssertCode(api.CodeBadRequest)
}

// alone debugs each test of a file by the run tests.list has for it, with a
// logpoint in every test, and says which tests it reached.
func alone(t *testing.T, owner *nytetest.Client, dir, path string) map[string][]string {
	t.Helper()
	type declared struct {
		Name string   `json:"name"`
		Line int      `json:"line"`
		Run  string   `json:"run"`
		Also []string `json:"also"`
	}
	tests := owner.Call("tests.list", params{"folder": dir, "path": path}).Decode[[]declared]("tests")
	reached := map[string][]string{}
	for _, test := range tests {
		var logs []params
		for _, other := range tests {
			logs = append(logs, params{"path": path, "line": other.Line + 1, "log": other.Name})
		}
		got := owner.Call("debug.launch", params{"folder": dir, "kind": "test", "path": path, "run": test.Run, "breakpoints": logs}).Decode[outcome]("")
		// A program this short may be over before js-debug says that it bound
		// the breakpoints that were not reached.
		for _, b := range got.Session.Breakpoints {
			if b.Log == test.Name && !b.Bound {
				t.Errorf("the logpoint of %s was not bound: %+v", test.Name, b)
			}
		}
		for _, hit := range got.Session.Logged {
			reached[test.Name] = append(reached[test.Name], hit.Text)
		}
		want := append([]string{test.Name}, test.Also...)
		slices.Sort(want)
		slices.Sort(reached[test.Name])
		differ(t, "the tests "+test.Run+" reached", reached[test.Name], want)
	}
	return reached
}

func TestATestIsDebuggedAloneByTheRunTheListOfItsFileHas(t *testing.T) {
	t.Parallel()
	dir := tree(t, map[string]string{
		"package.json": `{"type": "module", "scripts": {"test": "node --test"}}`,
		"sum.test.mjs": "import test, { describe } from \"node:test\";\n\ntest(\"adds\", () => {\n  void 1;\n});\n\ntest(\"adds up\", () => {\n  void 2;\n});\n\ndescribe(\"discount\", () => {\n  test(\"takes 10 (ten) % off\", () => {\n    void 3;\n  });\n});\n",
	})
	differ(t, "the tests of node", len(alone(t, js(t).Owner(), dir, "sum.test.mjs")), 3)
}

func TestAGoTestIsDebuggedAloneByTheRunTheListOfItsFileHas(t *testing.T) {
	t.Parallel()
	dlv(t)
	dir := tree(t, map[string]string{
		"go.mod":      "module example.com/sum\n\ngo 1.24\n",
		"sum_test.go": "package sum\n\nimport \"testing\"\n\nfunc TestSum(t *testing.T) {\n\tt.Log(1)\n}\n\nfunc TestSumOfNone(t *testing.T) {\n\tt.Log(2)\n}\n",
	})
	differ(t, "the tests of Go", len(alone(t, nytetest.New(t).Owner(), dir, "sum_test.go")), 2)
}
