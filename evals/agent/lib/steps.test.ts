import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, describe, test } from "node:test";
import { addUnfinishedCalls, endedBefore, numberSteps, readSteps } from "./steps.ts";
import type { CallEvent, TraceEvent } from "./trace.ts";

const control = mkdtempSync(path.join(tmpdir(), "nyte-eval-test-"));
after(() => rmSync(control, { recursive: true }));

const call = (id: string, tool: string): CallEvent => ({
  kind: "call",
  agent: "main",
  id,
  tool,
  input: {},
  output: "",
  outcome: "ok",
  ms: 1,
});

const said = (message: string, id: string, tool = "shell"): string =>
  JSON.stringify({
    type: "assistant",
    message: { id: message, content: [{ type: "tool_use", id, name: `mcp__nyte__${tool}` }] },
  });

void describe("steps", () => {
  void test("calls of one message share a step, in whatever order they ended", () => {
    const lines = [said("m1", "a"), said("m1", "b"), said("m2", "c")];
    writeFileSync(path.join(control, "main.transcript.jsonl"), `${lines.join("\n")}\n`);
    const events: TraceEvent[] = [
      { kind: "turn", turn: 1, from: "user", text: "go" },
      call("b", "shell"),
      call("a", "Edit"),
      call("c", "Read"),
    ];
    const steps = readSteps({ events: numberSteps(events, control, "all") });
    assert.deepEqual(
      steps.map(({ calls }) => calls.map(({ tool }) => tool)),
      [["shell", "Edit"], ["Read"]],
    );
  });

  void test("only neighbouring reads of a message overlap when parallel_calls is reads", () => {
    const sent = [
      ["a", "shell"],
      ["b", "Read"],
      ["c", "list"],
      ["d", "Edit"],
      ["e", "Read"],
    ] as const;
    const lines = sent.map(([id, tool]) => said("m1", id, tool));
    writeFileSync(path.join(control, "main.transcript.jsonl"), `${lines.join("\n")}\n`);
    const events = sent.map(([id, tool]) => call(id, tool));
    const [reads] = readSteps({ events: numberSteps(events, control, "reads") });
    assert.deepEqual(
      reads?.calls.map(({ batch }) => batch),
      [1, 2, 2, 3, 4],
    );
    const [all] = readSteps({ events: numberSteps(events, control, "all") });
    const [first, second] = all?.calls ?? [];
    assert.ok(first !== undefined && second !== undefined && !endedBefore(first, second));
  });

  void test("a call the end of the run cut off is added once, after the finished ones", () => {
    const block = { type: "tool_use", id: "b", name: "mcp__nyte__shell", input: { command: "x" } };
    const lines = [
      said("m1", "a"),
      JSON.stringify({ type: "assistant", message: { id: "m2", content: [block] } }),
    ];
    writeFileSync(path.join(control, "main.transcript.jsonl"), `${lines.join("\n")}\n`);
    const events = addUnfinishedCalls([call("a", "Read")], control);
    assert.deepEqual(
      events.map((event) => event.kind === "call" && [event.id, event.tool, event.input]),
      [
        ["a", "Read", {}],
        ["b", "shell", { command: "x" }],
      ],
    );
  });
});
