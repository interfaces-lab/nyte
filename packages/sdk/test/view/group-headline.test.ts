import assert from "node:assert/strict";
import { test } from "vitest";
import type { ThinkingPart, ToolClass, ToolPhase } from "../../src/view/step-parts.ts";
import { stepGroupFacts, stepGroupLine } from "../../src/view/group-headline.ts";
import type { StepPart } from "../../src/view/turn-groups.ts";

const SUCCESS = "ok";

const EXIT = "failed";

const STOPPED = "stopped";

let calls = 0;

function call(toolClass: ToolClass, phase: ToolPhase): StepPart {
  calls += 1;

  return {
    id: `call-${String(calls)}`,
    at: calls,
    endedAt: phase === "running" ? undefined : 1,
    kind: "tool",
    name: toolClass.kind,
    args: null,
    class: toolClass,
    phase,
    output: "",
    images: [],
    edits: [],
  };
}

const shell = (command: string, phase: ToolPhase) => call({ kind: "shell", command }, phase);

function thought(live: boolean): ThinkingPart {
  calls += 1;
  const id = `thought-${String(calls)}`;

  return {
    id,
    at: calls,
    endedAt: live ? undefined : 1,
    live,
    kind: "thinking",
    markdown: "Weighing the next step",
  };
}

function line(parts: readonly StepPart[], running: boolean) {
  return stepGroupLine({ parts, durationMs: 0, running });
}

function liveLine(parts: readonly StepPart[]) {
  const live = line(parts, true);

  return [live.verb, live.detail].filter(Boolean).join(" ");
}

function summary(parts: readonly StepPart[]) {
  return line(parts, false);
}

test.each<{
  readonly name: string;
  readonly parts: readonly StepPart[];
  readonly verb: string;
  readonly detail: string | undefined;
}>([
  {
    name: "a step whose calls all succeeded keeps its verb",
    parts: [shell("pnpm test", SUCCESS), shell("pnpm lint", SUCCESS)],
    verb: "Ran",
    detail: "2 commands",
  },
  {
    name: "a step that lost a call tallies each outcome instead of claiming a verb",
    parts: [shell("pnpm test", SUCCESS), shell("pnpm lint", SUCCESS), shell("rm -rf /", EXIT)],
    verb: "2 commands succeeded, 1 failed",
    detail: undefined,
  },
  {
    name: "a step with mixed calls tallies every outcome",
    parts: [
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
    parts: [shell("a", EXIT), shell("b", STOPPED)],
    verb: "1 call failed, 1 stopped",
    detail: undefined,
  },
  {
    name: "a script and an MCP call count as tools",
    parts: [
      call({ kind: "script" }, SUCCESS),
      call({ kind: "mcp", server: "linear", title: "List issues" }, SUCCESS),
    ],
    verb: "Ran",
    detail: "2 tools",
  },
  {
    name: "a step whose every call stopped says so",
    parts: [shell("a", STOPPED), shell("b", STOPPED)],
    verb: "2 calls stopped",
    detail: undefined,
  },
  {
    name: "a finished step counts each path once",
    parts: [
      call({ kind: "read", path: "/w/a.ts" }, SUCCESS),
      call({ kind: "read", path: "/w/a.ts" }, SUCCESS),
      call({ kind: "list", path: "/w" }, SUCCESS),
    ],
    verb: "Explored",
    detail: "1 directory, 1 file",
  },
  {
    name: "a finished step counts its searches with what it explored",
    parts: [
      call({ kind: "read", path: "/w/a.ts" }, SUCCESS),
      call({ kind: "read", path: "/w/b.ts" }, SUCCESS),
      call({ kind: "search", query: "foo", files: false }, SUCCESS),
      call({ kind: "search", query: "*.ts", files: true }, SUCCESS),
    ],
    verb: "Explored",
    detail: "2 files, 2 searches",
  },
])("$name", (row) => {
  assert.deepEqual(summary(row.parts), { verb: row.verb, detail: row.detail });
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

test("a live step leads with the tool of a call whose input is still being written, and doesn't count it", () => {
  const writing = call({ kind: "pending", tool: "edit" }, "running");

  assert.equal(liveLine([call({ kind: "read", path: "/w/a.ts" }, SUCCESS), writing]), "Editing");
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

function thoughtAt(markdown: string, at: number, endedAt: number | undefined): StepPart {
  return { ...thought(endedAt === undefined), at, endedAt, markdown };
}

test.each<{
  readonly name: string;
  readonly parts: readonly StepPart[];
  readonly running: boolean;
  readonly facts: Omit<ReturnType<typeof stepGroupFacts>, "entries" | "openKey"> & {
    readonly entries: number;
  };
}>([
  {
    name: "a settled thought is titled by its heading and timed from its start to its end",
    parts: [thoughtAt("**Checking the lease**\n\nThe lease is fine.", 1000, 3500)],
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
    parts: [thoughtAt("Weighing it", 1000, 1499)],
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
    parts: [thoughtAt("**Only a heading**", 1000, 3500)],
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
    parts: [thoughtAt("**Checking the lease**", -1_000_000_000, undefined)],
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
    parts: [thoughtAt("First", 1000, 2000), thoughtAt("Second", 2000, 4000)],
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
    parts: [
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
    parts: [call({ kind: "read", path: "/w/a.ts" }, "running")],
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
    parts: [],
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
  const facts = stepGroupFacts(row.parts, row.running);

  assert.deepEqual(
    { ...facts, entries: facts.entries.length, openKey: undefined },
    {
      ...row.facts,
      openKey: undefined,
    },
  );
  assert.equal(facts.openKey, row.parts[0]?.id);
});

test("a settled thought the server couldn't time ends where it started, not where the group did", () => {
  const timed = thoughtAt("Weighing it", 1000, 2000);
  const untimed: StepPart = {
    ...thoughtAt("Still weighing", 5000, 6000),
    endedAt: undefined,
  };

  assert.deepEqual(stepGroupFacts([timed, untimed], false).line, { verb: "Thought", detail: "4s" });
});
