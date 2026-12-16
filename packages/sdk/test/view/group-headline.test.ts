import assert from "node:assert/strict";
import { test } from "vitest";
import type { PartStatus, ToolClass, ToolPartState } from "../../src/view/work-to-messages.ts";
import { stepGroupFacts, stepGroupLine } from "../../src/view/group-headline.ts";
import type { ThinkingMessage } from "../../src/view/tool-words.ts";
import type { StepMessage } from "../../src/view/turn-parts.ts";

type Outcome = Extract<ToolPartState, { readonly phase: "settled" }>["outcome"] | "running";

const SUCCESS: Outcome = { kind: "ok", content: [] };

const EXIT: Outcome = { kind: "failed", message: "exit 1" };

const DENIED: Outcome = { kind: "rejected", reason: "denied" };

const STOPPED: Outcome = { kind: "stopped" };

const SETTLED: PartStatus = { kind: "settled", endedAt: 1 };

let calls = 0;

function call(toolClass: ToolClass, outcome: Outcome): StepMessage {
  calls += 1;
  const id = `call-${String(calls)}`;
  const base = { call: id, name: toolClass.kind, args: null, class: toolClass };

  return {
    id,
    at: calls,
    kind: "part",
    partKind: "tool",
    ...(outcome === "running"
      ? {
          state: { ...base, phase: "running", progress: null },
          status: { kind: "live" },
        }
      : {
          state: { ...base, phase: "settled", outcome, changes: null, edits: [] },
          status: SETTLED,
        }),
  };
}

const shell = (command: string, outcome: Outcome) => call({ kind: "shell", command }, outcome);

function thought(live: boolean): ThinkingMessage {
  calls += 1;
  const id = `thought-${String(calls)}`;

  return {
    id,
    at: calls,
    kind: "part",
    partKind: "thinking",
    state: { markdown: "Weighing the next step" },
    status: live ? { kind: "live" } : SETTLED,
  };
}

function line(messages: readonly StepMessage[], running: boolean) {
  return stepGroupLine({ messages, durationMs: 0, running });
}

function liveLine(messages: readonly StepMessage[]) {
  const live = line(messages, true);

  return [live.verb, live.detail].filter(Boolean).join(" ");
}

function summary(messages: readonly StepMessage[]) {
  return line(messages, false);
}

test.each<{
  readonly name: string;
  readonly messages: readonly StepMessage[];
  readonly verb: string;
  readonly detail: string | undefined;
}>([
  {
    name: "a step whose calls all succeeded keeps its verb",
    messages: [shell("pnpm test", SUCCESS), shell("pnpm lint", SUCCESS)],
    verb: "Ran",
    detail: "2 commands",
  },
  {
    name: "a step that lost a call tallies each outcome instead of claiming a verb",
    messages: [shell("pnpm test", SUCCESS), shell("pnpm lint", SUCCESS), shell("rm -rf /", DENIED)],
    verb: "2 commands succeeded, 1 failed",
    detail: undefined,
  },
  {
    name: "a step with mixed calls tallies every outcome",
    messages: [
      call({ kind: "read", path: "/w/a.ts" }, SUCCESS),
      shell("pnpm test", EXIT),
      shell("pnpm build", STOPPED),
      shell("sleep 1", STOPPED),
    ],
    verb: "1 file read, 1 failed, 2 stopped",
    detail: undefined,
  },
  {
    name: "a step whose every call failed or stopped never merges the two",
    messages: [shell("a", EXIT), shell("b", STOPPED)],
    verb: "1 call failed, 1 stopped",
    detail: undefined,
  },
  {
    name: "a denial counts as a failure",
    messages: [shell("a", EXIT), shell("b", DENIED)],
    verb: "2 calls failed",
    detail: undefined,
  },
  {
    name: "a step whose every call stopped says so",
    messages: [shell("a", STOPPED), shell("b", STOPPED)],
    verb: "2 calls stopped",
    detail: undefined,
  },
  {
    name: "a finished step counts each path once",
    messages: [
      call({ kind: "read", path: "/w/a.ts" }, SUCCESS),
      call({ kind: "read", path: "/w/a.ts" }, SUCCESS),
      call({ kind: "list", path: "/w" }, SUCCESS),
    ],
    verb: "Explored",
    detail: "1 directory, 1 file",
  },
  {
    name: "a finished step counts its searches with what it explored",
    messages: [
      call({ kind: "read", path: "/w/a.ts" }, SUCCESS),
      call({ kind: "read", path: "/w/b.ts" }, SUCCESS),
      call({ kind: "search", query: "foo", files: false }, SUCCESS),
      call({ kind: "search", query: "*.ts", files: true }, SUCCESS),
    ],
    verb: "Explored",
    detail: "2 files, 2 searches",
  },
])("$name", (row) => {
  assert.deepEqual(summary(row.messages), { verb: row.verb, detail: row.detail });
});

test("a live step counts its calls under the group's verb, which only climbs", () => {
  const a = call({ kind: "read", path: "/w/a.ts" }, SUCCESS);
  const b = call({ kind: "read", path: "/w/b.ts" }, "running");

  assert.equal(liveLine([a]), "Exploring a.ts");
  assert.equal(liveLine([a, b]), "Exploring 2 files");
  assert.equal(liveLine([a, b, shell("pnpm test", "running")]), "Exploring 2 files, ran 1 command");
  assert.equal(
    liveLine([a, b, shell("pnpm test", SUCCESS), thought(true)]),
    "Exploring 2 files, ran 1 command",
  );
  assert.equal(
    liveLine([
      a,
      call({ kind: "edit", path: "/w/lease.ts" }, "running"),
      shell("pnpm lint", SUCCESS),
    ]),
    "Editing lease.ts, explored a.ts, ran 1 command",
  );
  assert.equal(
    liveLine([shell("pnpm test", SUCCESS), shell("pnpm lint", "running")]),
    "Running 2 commands",
  );
});

test("a live step leaves failed calls out of its counts until it settles", () => {
  const steps = [call({ kind: "read", path: "/w/a.ts" }, SUCCESS), shell("pnpm test", EXIT)];

  assert.equal(liveLine(steps), "Exploring a.ts");
  assert.equal(summary(steps)?.verb, "1 file read, 1 failed");
});

test("a live step without calls is thinking, and once it settles it reads as a thought, never as planning", () => {
  assert.deepEqual(line([thought(true)], true), { verb: "Thinking", detail: undefined });
  assert.deepEqual(summary([thought(false)]), { verb: "Thought", detail: undefined });
});

function thoughtAt(markdown: string, at: number, endedAt: number | undefined): StepMessage {
  const message = { ...thought(endedAt === undefined), at };
  const state = { markdown };

  if (endedAt === undefined) return { ...message, state };

  return { ...message, state, status: { kind: "settled", endedAt } };
}

test.each<{
  readonly name: string;
  readonly messages: readonly StepMessage[];
  readonly running: boolean;
  readonly facts: Omit<ReturnType<typeof stepGroupFacts>, "entries" | "openKey"> & {
    readonly entries: number;
  };
}>([
  {
    name: "a settled thought is titled by its heading and timed from its start to its end",
    messages: [thoughtAt("**Checking the lease**\n\nThe lease is fine.", 1000, 3500)],
    running: false,
    facts: {
      entries: 1,
      line: { verb: "Checking the lease", detail: "3s" },
      thinkingOnly: true,
      titled: true,
      hasContent: true,
    },
  },
  {
    name: "a settled thought under half a second shows no time",
    messages: [thoughtAt("Weighing it", 1000, 1499)],
    running: false,
    facts: {
      entries: 1,
      line: { verb: "Thought", detail: undefined },
      thinkingOnly: true,
      titled: true,
      hasContent: true,
    },
  },
  {
    name: "a settled thought that is only a heading has nothing to open",
    messages: [thoughtAt("**Only a heading**", 1000, 3500)],
    running: false,
    facts: {
      entries: 1,
      line: { verb: "Only a heading", detail: "3s" },
      thinkingOnly: true,
      titled: true,
      hasContent: false,
    },
  },
  {
    name: "a running thought, however old, is thinking and untitled",
    messages: [thoughtAt("**Checking the lease**", -1_000_000_000, undefined)],
    running: true,
    facts: {
      entries: 1,
      line: { verb: "Thinking", detail: undefined },
      thinkingOnly: true,
      titled: false,
      hasContent: true,
    },
  },
  {
    name: "thoughts alone stay apart, and two settled thoughts are not titled",
    messages: [thoughtAt("First", 1000, 2000), thoughtAt("Second", 2000, 4000)],
    running: false,
    facts: {
      entries: 2,
      line: { verb: "Thought", detail: "3s" },
      thinkingOnly: true,
      titled: false,
      hasContent: true,
    },
  },
  {
    name: "thoughts beside a call merge, and a blank thought is dropped",
    messages: [
      thoughtAt("First", 1000, 2000),
      thoughtAt("Second", 2000, 3000),
      thoughtAt(" ", 3000, 3000),
      call({ kind: "read", path: "/w/a.ts" }, SUCCESS),
    ],
    running: false,
    facts: {
      entries: 2,
      line: { verb: "Explored", detail: "a.ts" },
      thinkingOnly: false,
      titled: false,
      hasContent: true,
    },
  },
  {
    name: "a running group's line ignores its age",
    messages: [call({ kind: "read", path: "/w/a.ts" }, "running")],
    running: true,
    facts: {
      entries: 1,
      line: { verb: "Exploring", detail: "a.ts" },
      thinkingOnly: false,
      titled: false,
      hasContent: true,
    },
  },
  {
    name: "an empty group has nothing to open",
    messages: [],
    running: false,
    facts: {
      entries: 0,
      line: { verb: "Thought", detail: undefined },
      thinkingOnly: true,
      titled: false,
      hasContent: false,
    },
  },
])("$name", (row) => {
  const facts = stepGroupFacts(row.messages, row.running);

  assert.deepEqual(
    { ...facts, entries: facts.entries.length, openKey: undefined },
    {
      ...row.facts,
      openKey: undefined,
    },
  );
  assert.equal(facts.openKey, row.messages[0]?.id);
});

test("a settled thought the server couldn't time ends where it started, not where the group did", () => {
  const timed = thoughtAt("Weighing it", 1000, 2000);
  const untimed: StepMessage = {
    ...thoughtAt("Still weighing", 5000, 6000),
    status: { kind: "settled", endedAt: undefined },
  };

  assert.deepEqual(stepGroupFacts([timed, untimed], false).line, { verb: "Thought", detail: "4s" });
});
