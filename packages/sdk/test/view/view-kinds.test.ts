import { expect, test } from "vitest";
import type { ThinkingPart, ToolClass, ToolPart } from "../../src/view/step-parts.ts";
import {
  changesRowView,
  stepRowView,
  thoughtProse,
  thoughtView,
} from "../../src/view/view-kinds.ts";
import type { StepPart } from "../../src/view/turn-groups.ts";

function settledTool(id: string, toolClass: ToolClass, text = ""): ToolPart {
  return {
    id,
    at: 1,
    endedAt: 2,
    kind: "tool",
    name: toolClass.kind,
    args: null,
    class: toolClass,
    phase: "ok",
    output: text,
    images: [],
    edits: [],
  };
}

const read = (id: string) => settledTool(id, { kind: "read", path: "src/a.ts" });

function script(id: string, calls: readonly ToolPart[]): ToolPart {
  return { ...settledTool(id, { kind: "script" }), name: "codemode", calls };
}

function running(call: ToolPart): ToolPart {
  return { ...call, endedAt: undefined, phase: "running" };
}

function thought(id: string, markdown: string): StepPart {
  return { id, at: 1, endedAt: 2, live: false, kind: "thinking", markdown };
}

function step(parts: readonly StepPart[], isRunning: boolean) {
  return { parts, running: isRunning } as const;
}

test.each<[string, readonly StepPart[], boolean, "entry" | "group", string | undefined]>([
  ["a settled single tool draws its entry alone", [read("a")], false, "entry", "tool"],
  ["a settled single thought stays a group", [thought("a", "Thinking")], false, "group", undefined],
  ["a running single tool stays a group", [running(read("a"))], true, "group", undefined],
  [
    "a step row still running with a settled single tool stays a group",
    [read("a")],
    true,
    "group",
    undefined,
  ],
  [
    "a script draws its entry alone, holding the calls it made",
    [script("s", [{ ...read("s:0"), id: "s:0" }])],
    false,
    "entry",
    "tool",
  ],
  [
    "a blank thought beside one tool leaves the tool alone",
    [thought("a", "  "), read("b")],
    false,
    "entry",
    "tool",
  ],
  ["two tools stay a group", [read("a"), read("b")], false, "group", undefined],
  ["an empty step is a group", [], false, "group", undefined],
])("%s", (_, parts, isRunning, kind, entry) => {
  const view = stepRowView(step(parts, isRunning));

  expect(view.kind).toBe(kind);
  expect(view.kind === "entry" ? view.entry.kind : undefined).toBe(entry);
  expect(view.kind === "entry" && view.entry.kind === "tool" ? view.entry.calls : []).toEqual(
    parts.flatMap((part) => (part.kind === "tool" ? (part.calls ?? []) : [])),
  );
});

test.each<[string, readonly StepPart[], readonly StepPart[]]>([
  ["a group that grows keeps its open state", [read("a")], [read("a"), read("b")]],
  [
    "a group whose first step settles keeps it",
    [running(read("a")), read("b")],
    [read("a"), read("b")],
  ],
])("the step group's open key: %s", (_, before, after) => {
  const keys = [stepRowView(step(before, true)), stepRowView(step(after, false))].map((view) =>
    view.kind === "group" ? view.facts.openKey : undefined,
  );

  expect(keys).toEqual(["a", "a"]);
});

function thinking(markdown: string, live: boolean): ThinkingPart {
  return { id: "th", at: 1, live, kind: "thinking", markdown };
}

const LIVE = true;

const ENDED = false;

const HEADED = "**Checking the lease**\n\nThe lease is fine.";

test.each<[string, string, boolean, boolean, ReturnType<typeof thoughtView>]>([
  [
    "a streaming thought reads Thinking over its whole text",
    HEADED,
    LIVE,
    false,
    { kind: "folded", streaming: true, label: "Thinking", body: HEADED },
  ],
  [
    "an ended thought folds under its heading",
    HEADED,
    ENDED,
    false,
    { kind: "folded", streaming: false, label: "Checking the lease", body: "The lease is fine." },
  ],
  [
    "an ended thought without a heading folds under Thought",
    "Weighing it",
    ENDED,
    false,
    { kind: "folded", streaming: false, label: "Thought", body: "Weighing it" },
  ],
  [
    "a thought shown live stays unfolded under Thought, heading and all",
    HEADED,
    ENDED,
    true,
    { kind: "unfolded", streaming: false, label: "Thought", body: HEADED },
  ],
  [
    "a thought that is only a heading draws its label alone",
    "**Only a heading**",
    ENDED,
    false,
    { kind: "label", streaming: false, label: "Only a heading" },
  ],
  [
    "a thought that has only started streaming draws Thinking alone",
    "",
    LIVE,
    false,
    { kind: "label", streaming: true, label: "Thinking" },
  ],
  ["an empty ended thought draws nothing", " ", ENDED, false, null],
])("thought: %s", (_, markdown, live, unfolded, view) => {
  expect(thoughtView(thinking(markdown, live), markdown, unfolded)).toEqual(view);
});

test.each<[string, boolean, boolean, string]>([
  ["a titled ended thought drops the heading its group shows", ENDED, true, "The lease is fine."],
  ["a titled streaming thought keeps it", LIVE, true, HEADED],
  ["an untitled one keeps it", ENDED, false, HEADED],
])("thought in a thinking group: %s", (_, live, titled, markdown) => {
  expect(thoughtProse(thinking(HEADED, live), HEADED, titled)).toEqual({
    markdown,
    streaming: live,
  });
});

const FILES = [{ path: "src/a.ts", added: 1, removed: 0 }] as const;

test.each<
  [
    string,
    "pending" | "ready",
    readonly (typeof FILES)[number][],
    ReturnType<typeof changesRowView>,
  ]
>([
  ["a working turn reserves the card's room", "pending", [], { kind: "reserved" }],
  ["a working turn reserves it even with changes so far", "pending", FILES, { kind: "reserved" }],
  [
    "an ended turn with changes shows the card, with how many files it leaves out",
    "ready",
    FILES,
    { kind: "card", files: FILES, more: 3 },
  ],
  ["an ended turn without changes shows nothing", "ready", [], null],
])("the summary row: %s", (_, state, files, view) => {
  expect(changesRowView({ state, files, more: 3 })).toEqual(view);
});
