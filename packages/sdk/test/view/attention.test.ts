import type { ActivityRecord, ChatsRow, IdChat, SettingsSetting } from "../../src/server/client.ts";
import { expect, test } from "vitest";
import {
  chatMarks,
  DEFAULT_ALERT_SETTINGS,
  planAttention,
  readAlertSettings,
} from "../../src/view/attention.ts";
import type {
  AlertSettings,
  AttentionDelivery,
  AttentionPlan,
  AttentionSeen,
} from "../../src/view/attention.ts";

function chat(id: string, status: ChatsRow["status"], row: Partial<ChatsRow> = {}): ChatsRow {
  return {
    id,
    title: id,
    created_at: "1970-01-01T00:00:00.010Z",
    updated_at: "1970-01-01T00:00:00.010Z",
    sequence: "1",
    ...(status === undefined ? {} : { status }),
    ...row,
  };
}

function ask(chatId: string, id = "p1"): ActivityRecord {
  return { id, app: "agent", state: "blocked", kind: "question", chat: chatId };
}

const child = { parent: "parent" };

function line(delivery: AttentionDelivery): string {
  return `${delivery.chat} ${delivery.state} "${delivery.title}": ${delivery.body} [${delivery.sound ? "sound" : ""}]`;
}

function summarise(plan: AttentionPlan) {
  return {
    seen: [...plan.seen].map((entry) => `${entry[0]}=${entry[1]}`),
    deliveries: plan.deliveries.map(line),
  };
}

test.each<{
  readonly name: string;
  readonly settings?: Partial<AlertSettings>;
  readonly previous: readonly (readonly [string, string])[] | undefined;
  readonly rows: readonly ChatsRow[];
  readonly records?: readonly ActivityRecord[];
  readonly since?: number;
  readonly plan: ReturnType<typeof summarise>;
}>([
  {
    name: "the first plan delivers nothing",
    previous: undefined,
    rows: [chat("own", "running")],
    records: [ask("own")],
    plan: { seen: ["own=waiting:p1"], deliveries: [] },
  },
  {
    name: "a chat's own question delivers",
    previous: [],
    rows: [chat("own", "running")],
    records: [ask("own")],
    plan: {
      seen: ["own=waiting:p1"],
      deliveries: ['own waiting "own": Needs your answer [sound]'],
    },
  },
  {
    name: "a chat created before the plans began doesn't deliver",
    previous: [],
    since: 11,
    rows: [chat("own", "running")],
    records: [ask("own")],
    plan: { seen: ["own=waiting:p1"], deliveries: [] },
  },
  {
    name: "the same question again delivers nothing",
    previous: [["own", "waiting:p1"]],
    rows: [chat("own", "running")],
    records: [ask("own")],
    plan: { seen: ["own=waiting:p1"], deliveries: [] },
  },
  {
    name: "a new question in the same run delivers again",
    previous: [["own", "waiting:p1"]],
    rows: [chat("own", "running")],
    records: [ask("own", "p2")],
    plan: {
      seen: ["own=waiting:p2"],
      deliveries: ['own waiting "own": Needs your answer [sound]'],
    },
  },
  {
    name: "a parent whose subagent asks waits and delivers; the subagent doesn't",
    previous: [["parent", "working"]],
    rows: [chat("parent", "running"), chat("child", "running", child)],
    records: [ask("child")],
    plan: {
      seen: ["parent=working:asking", "child=waiting:p1"],
      deliveries: ['parent waiting "parent": Needs your answer [sound]'],
    },
  },
  {
    name: "with subagents on a question its parent alerts for alerts once, on the parent",
    settings: { subagents: true },
    previous: [["parent", "working"]],
    rows: [chat("parent", "running"), chat("child", "running", child)],
    records: [ask("child")],
    plan: {
      seen: ["parent=working:asking", "child=waiting:p1"],
      deliveries: ['parent waiting "parent": Needs your answer [sound]'],
    },
  },
  {
    name: "a parent's answered subagent goes back to working and delivers nothing",
    previous: [["parent", "working:asking"]],
    rows: [chat("parent", "running"), chat("child", "running", child)],
    plan: { seen: ["parent=working", "child=working"], deliveries: [] },
  },
  {
    name: "a waiting subagent whose parent isn't listed alerts on itself",
    previous: [],
    rows: [chat("child", "running", child)],
    records: [ask("child")],
    plan: {
      seen: ["child=waiting:p1"],
      deliveries: ['child waiting "child": Needs your answer [sound]'],
    },
  },
  {
    name: "an idle parent's background subagent's question alerts once, on the parent",
    previous: [["parent", "ended:done"]],
    rows: [chat("parent", undefined), chat("child", "running", child)],
    records: [ask("child")],
    plan: {
      seen: ["parent=ended:done:asking", "child=waiting:p1"],
      deliveries: ['parent waiting "parent": Needs your answer [sound]'],
    },
  },
  {
    name: "an idle parent whose subagent's question is answered doesn't deliver its end again",
    settings: { subagents: true },
    previous: [
      ["parent", "ended:done:asking"],
      ["child", "waiting:p1"],
    ],
    rows: [chat("parent", undefined), chat("child", "running", child)],
    plan: { seen: ["parent=background", "child=working"], deliveries: [] },
  },
  {
    name: "a subagent below an archived parent alerts for its question itself",
    previous: [],
    rows: [chat("parent", undefined, { archived: true }), chat("child", "running", child)],
    records: [ask("child")],
    plan: {
      seen: ["parent=ended:done:asking", "child=waiting:p1"],
      deliveries: ['child waiting "child": Needs your answer [sound]'],
    },
  },
  {
    name: "a running chat is quiet",
    previous: [["live", "ended:done"]],
    rows: [chat("live", "running")],
    plan: { seen: ["live=working"], deliveries: [] },
  },
  {
    name: "a chat first seen idle is quiet",
    previous: [],
    rows: [chat("new", undefined, { unread: true })],
    plan: { seen: ["new=ended:done"], deliveries: [] },
  },
  {
    name: "an idle chat that is renamed delivers nothing",
    settings: { done: true },
    previous: [["done", "ended:done"]],
    rows: [chat("done", undefined, { title: "Renamed" })],
    plan: { seen: ["done=ended:done"], deliveries: [] },
  },
  {
    name: "a finished run delivers done when done is on",
    settings: { done: true },
    previous: [["done", "working"]],
    rows: [chat("done", "completed", { unread: true })],
    plan: { seen: ["done=ended:done"], deliveries: ['done done "done": Done []'] },
  },
  {
    name: "a finished run is quiet by default",
    previous: [["done", "working"]],
    rows: [chat("done", undefined)],
    plan: { seen: ["done=ended:done"], deliveries: [] },
  },
  {
    name: "a failure after an answer delivers",
    previous: [["failed", "waiting:p1"]],
    rows: [chat("failed", "failed")],
    plan: { seen: ["failed=ended:failed"], deliveries: ['failed failed "failed": Failed [sound]'] },
  },
  {
    name: "a stopped run says nothing",
    previous: [["stopped", "working"]],
    rows: [chat("stopped", "stopped", { unread: true })],
    plan: { seen: ["stopped=ended:stopped"], deliveries: [] },
  },
  {
    name: "a subagent's end counts for nothing without subagents",
    settings: { done: true },
    previous: [["child", "working"]],
    rows: [chat("child", "failed", child)],
    plan: { seen: ["child=ended:failed"], deliveries: [] },
  },
  {
    name: "a subagent's end delivers with subagents",
    settings: { subagents: true },
    previous: [["child", "working"]],
    rows: [chat("child", "failed", child)],
    plan: { seen: ["child=ended:failed"], deliveries: ['child failed "child": Failed [sound]'] },
  },
  {
    name: "an archived chat never counts",
    previous: [],
    rows: [chat("archived", "running", { archived: true })],
    records: [ask("archived")],
    plan: { seen: ["archived=waiting:p1"], deliveries: [] },
  },
  {
    name: "an unnamed chat is titled New Chat",
    previous: [["unnamed", "working"]],
    rows: [chat("unnamed", "failed", { title: "" })],
    plan: {
      seen: ["unnamed=ended:failed"],
      deliveries: ['unnamed failed "New Chat": Failed [sound]'],
    },
  },
  {
    name: "with notifications off nothing delivers",
    settings: { notifications: false, done: true },
    previous: [["done", "working"]],
    rows: [chat("own", "running"), chat("done", undefined)],
    records: [ask("own")],
    plan: { seen: ["own=waiting:p1", "done=ended:done"], deliveries: [] },
  },
  {
    name: "a state switched off is quiet but still tracked",
    settings: { waiting: false },
    previous: [],
    rows: [chat("own", "running")],
    records: [ask("own")],
    plan: { seen: ["own=waiting:p1"], deliveries: [] },
  },
])("$name", (row) => {
  const plan = planAttention({
    previous: row.previous === undefined ? undefined : new Map<IdChat, string>(row.previous),
    rows: row.rows,
    records: row.records ?? [],
    settings: { ...DEFAULT_ALERT_SETTINGS, ...row.settings },
    since: row.since ?? 0,
  });

  expect(summarise(plan)).toEqual(row.plan);
});

interface Moment {
  readonly rows: readonly ChatsRow[];
  readonly records?: readonly ActivityRecord[];
}

function told(...moments: readonly Moment[]): readonly (readonly string[])[] {
  let seen: AttentionSeen | undefined;

  return moments.map(({ rows, records = [] }) => {
    const plan = planAttention({
      previous: seen,
      rows,
      records,
      settings: { ...DEFAULT_ALERT_SETTINGS, done: true },
      since: 0,
    });

    seen = plan.seen;

    return plan.deliveries.map((delivery) => `${delivery.chat} ${delivery.state}`);
  });
}

const workflow: ActivityRecord = {
  id: "parent/task_1",
  app: "subagent",
  state: "working",
  chat: "parent",
};

test("a chat is done once the run its last subagent's report starts has ended", () => {
  const reading = chat("reader", "running", child);
  const writing = chat("writer", "running", child);

  expect(
    told(
      { rows: [chat("parent", "running"), reading, writing] },
      { rows: [chat("parent", undefined), reading, writing] },
      { rows: [chat("parent", "running"), writing] },
      { rows: [chat("parent", undefined), writing] },
      { rows: [chat("parent", undefined)] },
      { rows: [chat("parent", "running")] },
      { rows: [chat("parent", undefined)] },
    ),
  ).toEqual([[], [], [], [], [], [], ["parent done"]]);
});

test("a workflow holds a chat's Done, and one the owner stops leaves nothing to tell", () => {
  expect(
    told(
      { rows: [chat("parent", "running")], records: [workflow] },
      { rows: [chat("parent", undefined)], records: [workflow] },
      { rows: [chat("parent", undefined)] },
    ),
  ).toEqual([[], [], []]);
});

test("a command left running, such as a dev server, doesn't hold a chat's Done", () => {
  const command = { ...workflow, app: "job" };

  expect(
    told(
      { rows: [chat("parent", "running")], records: [command] },
      { rows: [chat("parent", undefined)], records: [command] },
    ),
  ).toEqual([[], ["parent done"]]);
});

test("a run that fails with a message waiting behind it is told once, and so is the next that fails", () => {
  const running = (last?: string): ChatsRow =>
    chat("own", "running", last === undefined ? {} : { last_failed: `run_${last}` });

  expect(
    told(
      { rows: [running()] },
      { rows: [running("a")] },
      { rows: [running("a")] },
      { rows: [running("b")] },
      { rows: [chat("own", "failed", { last_failed: "run_c" })] },
      { rows: [running("c")] },
      { rows: [chat("own", undefined, { last_failed: "run_c" })] },
      { rows: [chat("own", "failed", { last_failed: "run_d" })] },
    ),
  ).toEqual([
    [],
    ["own failed"],
    [],
    ["own failed"],
    ["own failed"],
    [],
    ["own done"],
    ["own failed"],
  ]);
});

test("a chat first seen with a run that failed before isn't told", () => {
  const rows = [chat("own", "running", { last_failed: "run_a" })];

  expect(told({ rows }, { rows })).toEqual([[], []]);
});

test("a report's run that fails at once is told", () => {
  expect(
    told(
      { rows: [chat("parent", undefined)], records: [workflow] },
      { rows: [chat("parent", "failed")] },
    ),
  ).toEqual([[], ["parent failed"]]);
});

test("a subagent's question is told once, though its parent's reply ends before the answer", () => {
  const asking = { records: [ask("child")] };
  const below = chat("child", "running", child);

  expect(
    told(
      { rows: [chat("parent", "running"), below] },
      { rows: [chat("parent", "running"), below], ...asking },
      { rows: [chat("parent", undefined), below], ...asking },
      { rows: [chat("parent", undefined), below] },
    ),
  ).toEqual([[], ["parent waiting"], [], []]);
});

test("a row read before a report's run is marked by the chat's row in the live list", () => {
  const marks = chatMarks([chat("parent", "running")], []);

  expect(marks(chat("parent", undefined))).toBe("working");
  expect(marks(chat("older", undefined))).toBe("done");
});

test("the notifications settings read their values, then their defaults", () => {
  const setting = (
    id: string,
    type: SettingsSetting["type"],
    value: unknown,
    fallback: unknown,
  ): SettingsSetting => ({ id, title: id, type, source: "server", value, default: fallback });

  expect(
    readAlertSettings([
      setting("notifications.when", "multiple", ["waiting", "done"], ["waiting", "failed"]),
      setting("notifications.subagents", "switch", undefined, true),
    ]),
  ).toEqual({ notifications: true, waiting: true, failed: false, done: true, subagents: true });

  expect(
    readAlertSettings([setting("notifications.when", "multiple", undefined, ["failed"])]),
  ).toEqual({ ...DEFAULT_ALERT_SETTINGS, waiting: false });

  expect(readAlertSettings([setting("notifications.when", "multiple", [], ["waiting"])])).toEqual({
    ...DEFAULT_ALERT_SETTINGS,
    notifications: false,
    waiting: false,
    failed: false,
  });

  expect(readAlertSettings([])).toEqual(DEFAULT_ALERT_SETTINGS);
});
