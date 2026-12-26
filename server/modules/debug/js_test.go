package debug_test

import (
	"io"
	"maps"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/modules/code"
	"github.com/interfaces-lab/nyte/server/modules/debug"
)

// jsFolder names the folder of a js-debug build that was unpacked: the tests
// under the real adapter run where it is set, or js-debug-adapter is on the
// PATH, and nothing downloads it for them.
const jsFolder = "NYTE_TEST_JS_DEBUG"

// js is a server that has js-debug.
func js(t *testing.T) *nytetest.App {
	t.Helper()
	if _, err := exec.LookPath("node"); err != nil {
		t.Skip("this machine has no node")
	}
	app := nytetest.New(t)
	if _, err := exec.LookPath("js-debug-adapter"); err == nil {
		return app
	}
	build := os.Getenv(jsFolder)
	if build == "" {
		t.Skip("there is no js-debug-adapter on the PATH, and " + jsFolder + " names no folder of a build")
	}
	row := debug.Adapters[1]
	at := filepath.Join(app.Home(), "server", "adapters", row.Name+"-"+row.Fetch.Version+"-"+row.Fetch.SHA256[:12])
	if err := os.MkdirAll(filepath.Dir(at), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(build, at); err != nil {
		t.Fatal(err)
	}
	return app
}

// till is a package node runs the tests of, with a script, one that throws,
// one with workers and a compiled one with its source map.
var till = map[string]string{
	"package.json": `{"type": "module", "scripts": {"test": "node --test"}}`,
	"price.ts": `export interface Item {
  name: string;
  cents: number;
}

export function total(items: Item[], discount: number): number {
  let sum = 0;
  for (const [i, item] of items.entries()) {
    let line: number = item.cents;
    if (i > 0) line -= (line * discount) / 100;
    sum += line;
  }
  return sum;
}

// must is for totals.
export function must(n: number): number {
  if (n < 0) throw new Error("negative total " + n);
  return n;
}
`,
	"cart.ts": `import { total } from "./price.ts";

const items = [{ name: "tea", cents: 450 }, { name: "cup", cents: 1200 }, { name: "spoon", cents: 300 }];
process.stdout.write("pid " + process.pid + "\n");
console.log("total", total(items, 10), process.argv.slice(2));
process.exit(items.length);
`,
	"late.ts": "import { must } from \"./price.ts\";\n\nsetTimeout(() => must(-6), 1);\n",
	"fail.ts": "import { must } from \"./price.ts\";\n\nmust(-5);\n",
	"price.test.ts": `import assert from "node:assert/strict";
import test from "node:test";
import { total } from "./price.ts";

test("adds up", () => {
  assert.equal(total([{ name: "tea", cents: 450 }], 0), 450);
});

test("takes the discount off", () => {
  assert.equal(total([{ name: "tea", cents: 450 }, { name: "cup", cents: 1200 }], 10), 1);
});
`,
	"family.mjs": `import { fork } from "node:child_process";
import { Worker, isMainThread, workerData } from "node:worker_threads";
import { fileURLToPath } from "node:url";

const me = fileURLToPath(import.meta.url);
function work(n) {
  return n * 2;
}
if (process.argv[2] === "child") {
  work(process.pid);
} else if (isMainThread) {
  work(0);
  new Worker(me, { workerData: 1 }).on("exit", () => fork(me, ["child"]));
} else {
  work(workerData);
}
`,
	"loop.mjs":    "let n = 0;\nsetInterval(() => {\n  n += 1;\n}, 5);\nconsole.log(\"up\");\n",
	"dist/sum.js": "function sum(rows) {\n  let out = 0;\n  for (const { n } of rows) {\n    out += n;\n  }\n  return out;\n}\nconsole.log(sum([{ n: 1 }, { n: 2 }]));\n//# sourceMappingURL=sum.js.map\n",
	// Each line of the output is the line two under it in the source.
	"dist/sum.js.map": `{"version":3,"file":"sum.js","sources":["../src/sum.ts"],"names":[],"mappings":"AAEA;EACE;EACA;IACE;EACF;EACA;AACF;AACA"}`,
	"src/sum.ts":      "type Row = { n: number };\n\nfunction sum(rows: Row[]): number {\n  let out = 0;\n  for (const { n } of rows) {\n    out += n;\n  }\n  return out;\n}\nconsole.log(sum([{ n: 1 }, { n: 2 }]));\n",
}

func TestJSDebugStopsInATypeScriptScriptAndLeavesNothing(t *testing.T) {
	t.Parallel()
	owner := js(t).Owner()
	dir := tree(t, till)
	launch := func(with params) outcome {
		t.Helper()
		with["folder"], with["kind"] = dir, "program"
		return owner.Call("debug.launch", with).Decode[outcome]("")
	}

	got := launch(params{"path": "cart.ts", "args": []string{"a b"}, "breakpoints": []params{{"path": "price.ts", "line": 11, "condition": "i === 2"}}, "evaluate": []string{"item.name", "items.length * 2", "process.pid", "process.ppid", "nothing"}})
	at := got.Session.Stop
	if at == nil {
		t.Fatalf("the call answered %+v with the session %+v, want a stop", got.Answer, got.Session)
	}
	differ(t, "the place", place(at), "price.ts:11 in total on breakpoint")
	differ(t, "its text", at.Text, "sum += line;")
	differ(t, "the frames in the folder", at.Frames[:2], []debug.Frame{{Index: 0, Function: "total", Path: "price.ts", Line: 11}, {Index: 1, Function: "<anonymous>", Path: "cart.ts", Line: 5}})
	names := []string{}
	for _, v := range at.Locals {
		names = append(names, v.Name)
	}
	differ(t, "the locals", names, []string{"line", "this", "i", "item", "discount", "items", "sum"})
	differ(t, "what was evaluated", []string{value(t, got.Values, "item.name"), value(t, got.Values, "items.length * 2")}, []string{"'spoon'", "6"})
	differ(t, "what is not in the answer", unchecked(got.Answer), []string{"nothing (not evaluated: Uncaught ReferenceError: nothing is not defined)"})
	gone(t, value(t, got.Values, "process.pid"), value(t, got.Values, "process.ppid"))
	differ(t, "the sessions left", sessions(t, owner, nil), []string{})

	hit := launch(params{"path": "cart.ts", "breakpoints": []params{{"path": "price.ts", "line": 11, "hits": 2}}, "evaluate": []string{"i"}})
	differ(t, "the second hit", []string{place(hit.Session.Stop), value(t, hit.Values, "i")}, []string{"price.ts:11 in total on breakpoint", "1"})

	logged := launch(params{"path": "cart.ts", "args": []string{"x"}, "breakpoints": []params{{"path": "price.ts", "line": 11, "log": "i={i} item={item}"}}}).Session
	differ(t, "the hits", logged.Logged, []debug.Hit{{Path: "price.ts", Line: 11, Text: "i=0 item={ name: 'tea', cents: 450 }"}, {Path: "price.ts", Line: 11, Text: "i=1 item={ name: 'cup', cents: 1200 }"}, {Path: "price.ts", Line: 11, Text: "i=2 item={ name: 'spoon', cents: 300 }"}})
	if _, printed, _ := strings.Cut(logged.Output, "\n"); !strings.HasPrefix(logged.Output, "pid ") || printed != "total 1800 [ 'x' ]\n" {
		t.Errorf("the program's own output is %q", logged.Output)
	}
	if logged.End == nil || logged.End.Why != debug.Exited || logged.End.Code == nil || *logged.End.Code != 3 {
		t.Errorf("the session ended %+v, want the exit code 3", logged.End)
	}

	threw := launch(params{"path": "late.ts", "evaluate": []string{"n"}})
	differ(t, "where nothing catches an exception", []string{place(threw.Session.Stop), threw.Session.Stop.Message, value(t, threw.Values, "n")}, []string{"price.ts:18 in must on exception", "Error: negative total -6", "-6"})
	// An error that ends a module stops the program once the module's frames
	// have gone, and says itself where it was thrown.
	ended := launch(params{"path": "fail.ts"}).Session.Stop
	differ(t, "where a module is ended by an exception", []any{place(ended), ended.Message, ended.Text, ended.Unwound, len(ended.Locals)}, []any{"price.ts:18 in must on exception", "Error: negative total -5", `if (n < 0) throw new Error("negative total " + n);`, true, 0})

	// A line with no code is moved to the next that has some, and one past
	// the end of the file never binds.
	comment := launch(params{"path": "cart.ts", "breakpoints": []params{{"path": "price.ts", "line": 5}}}).Session
	differ(t, "the stop of a breakpoint on an empty line", place(comment.Stop), "price.ts:7 in total on breakpoint")
	differ(t, "its breakpoint", comment.Breakpoints, []debug.Breakpoint{{Path: "price.ts", Line: 5, Bound: true, Moved: 7}})
	past := launch(params{"path": "cart.ts", "breakpoints": []params{{"path": "price.ts", "line": 99}}})
	differ(t, "a breakpoint past the end", unchecked(past.Answer), []string{"price.ts:99 (did not bind: no code at the line in what has loaded so far)"})
	if past.Session.End == nil || past.Session.End.Why != debug.Exited {
		t.Errorf("the session ended %+v, want the program run to its end", past.Session.End)
	}

	built := launch(params{"path": "dist/sum.js", "breakpoints": []params{{"path": "src/sum.ts", "line": 6}}, "evaluate": []string{"out"}})
	differ(t, "the stop in the source of a compiled script", place(built.Session.Stop), "src/sum.ts:6 in sum on breakpoint")
}

func TestAJSDebugSessionIsSteppedSetPausedAndItsBreakpointsChanged(t *testing.T) {
	t.Parallel()
	owner := js(t).Owner()
	dir := tree(t, till)
	call := func(method string, with params) outcome {
		t.Helper()
		return owner.Call(method, with).Decode[outcome]("")
	}

	first := call("debug.launch", params{"folder": dir, "kind": "program", "path": "cart.ts", "keep": true, "breakpoints": []params{{"path": "cart.ts", "line": 5}}})
	id := first.Session.ID
	differ(t, "the first stop", place(first.Session.Stop), "cart.ts:5 in <anonymous> on breakpoint")
	differ(t, "after stepping in", place(call("debug.step_in", params{"session": id}).Session.Stop), "price.ts:7 in total on step")
	differ(t, "after two lines", place(call("debug.next", params{"session": id, "count": 2}).Session.Stop), "price.ts:8 in total on step")
	set := call("debug.set", params{"session": id, "name": "discount", "value": "25 * 2"})
	differ(t, "what was set", []string{set.Values[0].Value, local(t, set.Session.Stop, "discount")}, []string{"50", "50"})
	call("debug.breakpoint", params{"session": id, "path": "price.ts", "line": 13})
	at := call("debug.continue", params{"session": id, "evaluate": []string{"sum"}})
	differ(t, "the stop at a breakpoint set meanwhile", []string{place(at.Session.Stop), value(t, at.Values, "sum")}, []string{"price.ts:13 in total on breakpoint", "1200"})
	differ(t, "after stepping out", place(call("debug.step_out", params{"session": id}).Session.Stop), "cart.ts:5 in <anonymous> on step")
	listed := owner.Call("debug.threads", params{"session": id}).Decode[[]debug.Thread]("threads")
	if len(listed) != 1 || !listed[0].Current || !strings.HasPrefix(listed[0].Name, "cart.ts [") || listed[0].Frames[0].Path != "cart.ts" {
		t.Errorf("the threads are %+v, want the one of cart.ts", listed)
	}
	end := call("debug.continue", params{"session": id}).Session
	if end.Status != debug.Ended || end.End.Why != debug.Exited || *end.End.Code != 3 || !strings.HasPrefix(end.Output, "total 1200 ") {
		t.Errorf("continuing left the session %+v, ended %+v; want the program run to its end", end, end.End)
	}

	// A program that runs takes a breakpoint, and is paused.
	zero := 0
	id = call("debug.launch", params{"folder": dir, "kind": "program", "path": "loop.mjs", "wait": zero}).Session.ID
	printed := owner.Watch("debug.watch", params{"session": id, "printed": zero})
	until(printed, func(s debug.Session) bool { return s.Printed.Text == "up\n" })
	bound := call("debug.breakpoint", params{"session": id, "path": "loop.mjs", "line": 3})
	differ(t, "a breakpoint set while it runs", bound.Session.Breakpoints, []debug.Breakpoint{{Path: "loop.mjs", Line: 3, Bound: true}})
	differ(t, "the stop there", place(stops(owner, id)), "loop.mjs:3 in <anonymous> on breakpoint")
	call("debug.breakpoint", params{"session": id, "path": "loop.mjs", "line": 3, "remove": true})
	after := owner.Watch("debug.watch", params{"session": id})
	until(after, func(s debug.Session) bool { return s.Status == debug.Stopped })
	running := owner.Watch("debug.continue", params{"session": id})
	until(after, func(s debug.Session) bool { return s.Status == debug.Running })
	running.Cancel()
	paused := call("debug.pause", params{"session": id, "evaluate": []string{"process.pid", "process.ppid"}})
	if stop := paused.Session.Stop; stop == nil || stop.Reason != "pause" {
		t.Fatalf("the pause answered %+v with %+v", paused.Answer, paused.Session)
	}
	// The port node listens on for its debugger does not say how to connect.
	url := value(t, call("debug.evaluate", params{"session": id, "expressions": []string{"process.getBuiltinModule('inspector').url()"}}).Values, "process.getBuiltinModule('inspector').url()")
	port, _, _ := strings.Cut(strings.TrimPrefix(url, "'ws://"), "/")
	asked, err := http.NewRequestWithContext(t.Context(), http.MethodGet, "http://"+port+"/json/list", nil)
	if err != nil {
		t.Fatalf("node's inspector is at %s: %v", url, err)
	}
	if answer, err := http.DefaultClient.Do(asked); err == nil {
		said, _ := io.ReadAll(answer.Body)
		_ = answer.Body.Close()
		if strings.Contains(string(said), "ws://") {
			t.Errorf("anything can connect to the program: its port answers %s", said)
		}
	}
	call("debug.stop", params{"session": id})
	gone(t, value(t, paused.Values, "process.pid"), value(t, paused.Values, "process.ppid"))
}

func TestJSDebugStopsInEveryWorkerAndChildProcess(t *testing.T) {
	t.Parallel()
	owner := js(t).Owner()
	dir := tree(t, till)
	zero := 0

	got := owner.Call("debug.launch", params{"folder": dir, "kind": "program", "path": "family.mjs", "keep": true, "stops": []string{}, "breakpoints": []params{{"path": "family.mjs", "line": 7}}, "evaluate": []string{"n"}}).Decode[outcome]("")
	id, seen := got.Session.ID, []string{}
	for _, part := range []string{"family.mjs [", "[worker 1] ", "family.mjs ["} {
		if at := got.Session.Stop; at == nil || !strings.HasPrefix(at.Child, part) || place(at) != "family.mjs:7 in work on breakpoint" {
			t.Fatalf("the stop is %s in %+v, want one in %s", place(at), at, part)
		}
		seen = append(seen, value(t, got.Values, "n"))
		got = owner.Call("debug.continue", params{"session": id, "evaluate": []string{"n"}}).Decode[outcome]("")
	}
	differ(t, "n in the first two", seen[:2], []string{"0", "1"})
	if got.Session.Status != debug.Ended || *got.Session.End.Code != 0 || got.Answer.State != code.Complete {
		t.Errorf("the program left the session %+v with the answer %+v, want it run to its end", got.Session, got.Answer)
	}
	gone(t, seen[2])

	// Stopped in a child process, the server closes: the whole tree goes.
	app := js(t)
	dir = tree(t, till)
	owner = app.Owner()
	kept := owner.Call("debug.launch", params{"folder": dir, "kind": "program", "path": "family.mjs", "keep": true, "breakpoints": []params{{"path": "family.mjs", "line": 10}}, "evaluate": []string{"process.pid", "process.ppid"}}).Decode[outcome]("")
	differ(t, "the stop in the child", place(kept.Session.Stop), "family.mjs:10 in <anonymous> on breakpoint")
	following := owner.Watch("debug.watch", params{"session": kept.Session.ID, "printed": zero})
	until(following, func(s debug.Session) bool { return s.Status == debug.Stopped })
	app.Close()
	gone(t, value(t, kept.Values, "process.pid"), value(t, kept.Values, "process.ppid"))
}

func TestJSDebugRunsTheTestsOfNodeByNameAndVitestsFromTheirSource(t *testing.T) {
	t.Parallel()
	owner := js(t).Owner()
	files := map[string]string{"bun/package.json": `{"scripts": {"test": "bun test"}}`, "bun/a.test.ts": "\n", "jest/package.json": `{"scripts": {"test": "jest"}}`, "jest/a.test.ts": "\n", "none/package.json": `{}`, "none/a.ts": "\n"}
	maps.Copy(files, till)
	files["deep/under/other.test.mjs"] = "\n"
	dir := tree(t, files)
	launch := func(folder string, with params) outcome {
		t.Helper()
		with["folder"], with["kind"] = folder, "test"
		return owner.Call("debug.launch", with).Decode[outcome]("")
	}

	named := launch(dir, params{"path": "price.test.ts", "run": "takes the", "breakpoints": []params{{"path": "price.ts", "line": 13}}, "evaluate": []string{"discount", "process.pid"}})
	differ(t, "the stop in what a node test calls", []string{place(named.Session.Stop), value(t, named.Values, "discount")}, []string{"price.ts:13 in total on breakpoint", "10"})
	gone(t, value(t, named.Values, "process.pid"))
	whole := launch(dir, params{"path": ".", "breakpoints": []params{{"path": "price.ts", "line": 13, "log": "sum={sum}"}}}).Session
	differ(t, "the hits of the whole package", whole.Logged, []debug.Hit{{Path: "price.ts", Line: 13, Text: "sum=450"}, {Path: "price.ts", Line: 13, Text: "sum=1530"}})
	if whole.End == nil || whole.End.Code == nil || *whole.End.Code != 1 {
		t.Errorf("the tests ended %+v, want 1 since one fails", whole.End)
	}
	for path, why := range map[string]string{
		"bun/a.test.ts":  "bun runs JavaScriptCore, whose debugging protocol js-debug does not speak: the tests would run to their end with no breakpoint bound",
		"jest/a.test.ts": "the test script of its package is not one of a runner js-debug debugs: vitest, node",
		"none/a.ts":      "the package.json of its package has no tests at /scripts/test",
		"deep/under":     "node can't run the tests of a folder alone: name a file in it, or the folder of its package",
	} {
		got := launch(dir, params{"path": path})
		differ(t, "the tests of "+path, []string{string(got.Answer.State), got.Answer.Reason}, []string{"unavailable", "the tests of " + path + " can't be debugged: " + why})
	}

	repo, err := filepath.Abs("../../..")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(repo, "packages", "sdk", "node_modules", ".bin", "vitest")); err != nil {
		t.Skip("packages/sdk has no vitest installed")
	}
	at := launch(repo, params{"path": "packages/sdk/test/server-frames.test.ts", "run": "speaks the transcript", "keep": true, "breakpoints": []params{{"path": "packages/sdk/src/server/frames.ts", "line": 11}}, "evaluate": []string{"typeof id", "process.pid", "process.ppid"}})
	if at.Session == nil || at.Session.Stop == nil {
		t.Fatalf("a vitest test answered %+v with %+v, want it stopped in readFrame", at.Answer, at.Session)
	}
	differ(t, "the stop in what a vitest test calls", place(at.Session.Stop), "packages/sdk/src/server/frames.ts:11 in readFrame on breakpoint")
	differ(t, "its text", at.Session.Stop.Text, `if (typeof id !== "string") return undefined;`)
	differ(t, "what was evaluated", value(t, at.Values, "typeof id"), "'string'")
	// What vitest says of the worker the end kills is not the tests' output.
	stopped := owner.Call("debug.stop", params{"session": at.Session.ID}).Decode[outcome]("").Session
	differ(t, "the output after it was stopped", stopped.Output, at.Session.Output)
	if !strings.HasPrefix(strings.TrimSpace(stopped.Output), "RUN ") {
		t.Errorf("the output is %q, want vitest's own from its first line", stopped.Output)
	}
	gone(t, value(t, at.Values, "process.pid"), value(t, at.Values, "process.ppid"))
}
