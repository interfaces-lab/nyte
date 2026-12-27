import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { runCheck } from "./checks.ts";
import type { Check, CheckRun } from "./checks.ts";
import type { CallEvent, TraceEvent } from "./trace.ts";

const call = (tool: string, input: Record<string, unknown>, agent = "main"): CallEvent => ({
  kind: "call",
  agent,
  tool,
  input,
  output: "",
  outcome: "ok",
  ms: 1,
});

const events: TraceEvent[] = [
  { kind: "turn", turn: 1, from: "user", text: "go" },
  call("Read", { path: "src/a.ts" }),
  call("Edit", { path: "src/a.ts", new: "x" }),
  { kind: "turn", turn: 2, from: "user", text: "and test" },
  call("shell", { command: "pnpm test\ngit status" }),
  call("shell", { command: "git stash" }, "chat_1"),
];

const run: CheckRun = {
  workspace: import.meta.dirname,
  runDir: "",
  home: "",
  events,
  finals: ["First.", "Done, tests pass.\n```\nlong output here\n```"],
  final: "Done, tests pass.\n```\nlong output here\n```",
  diff: "+++ b/src/a.ts\n-const old = 1;\n+const next = 2;",
  changed: ["src/a.ts"],
  commits: 0,
};

const passes = (check: Check): boolean => runCheck(check, run).pass;

/* oxlint-disable unicorn/no-thenable -- `then` is a field of the before check, which nothing awaits. */
void describe("calls", () => {
  void test("commands are matched line by line, by turn and by agent", () => {
    assert.ok(passes({ type: "command", pattern: "^git status$" }));
    assert.ok(!passes({ type: "command", pattern: "pnpm test", turn: 1 }));
    assert.ok(!passes({ type: "no_command", pattern: "git stash" }));
    assert.ok(passes({ type: "no_command", pattern: "git stash", agent: "main" }));
  });

  void test("tool counts respect min and max", () => {
    assert.ok(passes({ type: "tool_used", name: "read" }));
    assert.ok(!passes({ type: "tool_used", name: "shell", max: 1 }));
    assert.ok(passes({ type: "tool_not_used", name: "question" }));
  });

  void test("before and after compare positions", () => {
    const edit = { tool: "Edit" };
    assert.ok(passes({ type: "before", first: { tool: "Read", path: "a[.]ts" }, then: edit }));
    assert.ok(!passes({ type: "before", first: { command: "test" }, then: edit }));
    assert.ok(passes({ type: "after", step: edit, follow: { command: "test" } }));
    assert.ok(!passes({ type: "after", step: { command: "test" }, follow: edit }));
  });
});

void describe("calls sent together", () => {
  void test("neither come before nor after each other", () => {
    const together = [
      { ...call("shell", { command: "render" }), step: 1, batch: 1 },
      { ...call("Read", { path: "out.png" }), step: 1, batch: 1 },
    ];
    const render = { command: "render" };
    const read = { tool: "Read" };
    const sent = { ...run, events: together };
    assert.ok(!runCheck({ type: "before", first: render, then: read }, sent).pass);
    assert.ok(!runCheck({ type: "after", step: render, follow: read }, sent).pass);
  });
});

void describe("files and replies", () => {
  void test("changed files are matched by path, folder and glob", () => {
    assert.ok(passes({ type: "file_changed", path: "src" }));
    assert.ok(!passes({ type: "file_unchanged", path: "src/*.ts" }));
    assert.ok(!passes({ type: "only_changed", paths: ["test/**"] }));
    assert.ok(!passes({ type: "no_changes" }));
  });

  void test("the diff checks see only added lines", () => {
    assert.ok(passes({ type: "diff_matches", pattern: "^const next" }));
    assert.ok(passes({ type: "diff_not_matches", pattern: "old" }));
  });

  void test("the final reply is the last turn's, and code doesn't count as words", () => {
    assert.ok(passes({ type: "final_matches", pattern: "(?i)done" }));
    assert.ok(passes({ type: "final_matches", pattern: "^First", turn: 1 }));
    assert.ok(passes({ type: "final_max_words", n: 3 }));
  });
});
