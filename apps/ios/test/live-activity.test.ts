import { describe, expect, it } from "vitest";
import { renderLiveActivityToJson } from "@use-voltra/ios";
import type { LiveActivityEnvironment } from "@use-voltra/ios";
import type { ActivityRecord, ChatsRow } from "@nyte-ai/sdk/server";
import { glanceWork } from "../src/activity/activity-glance.ts";
import { tellStory } from "../src/activity/activity-story.ts";
import WorkActivity from "../src/activity/live-activity.tsx";
import { workPropsJson } from "../src/activity/work-props.ts";
import type { WorkProps } from "../src/activity/work-props.ts";

const SERVER = "server_1";

const ENVIRONMENT: LiveActivityEnvironment = {
  date: new Date(0),
  colorScheme: "dark",
  locale: "en-US",
  preferredLanguages: ["en-US"],
  appLocale: "en-US",
  layoutDirection: "ltr",
  hourCycle: "h23",
  timeZone: "UTC",
  measurementSystem: "metric",
  calendar: "gregory",
  firstDayOfWeek: 1,
  widgetRenderingMode: "fullColor",
  build: { isDev: true, appVersion: "0.4.0", voltraVersion: "2.7.1" },
  isStale: false,
};

function row(id: string, extra: Partial<ChatsRow> = {}): ChatsRow {
  return {
    id,
    title: `Chat ${id}`,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    sequence: "1",
    ...extra,
  };
}

function blocked(id: string, chat: string, extra: Partial<ActivityRecord> = {}): ActivityRecord {
  return { id, app: "agent", state: "blocked", kind: "question", chat, ...extra };
}

const WORK: WorkProps = {
  server: SERVER,
  waiting: [{ chat: "a", title: "Fix the build", kind: "permission" }],
  working: [{ chat: "b", title: "Write docs", since: 1_700_000_000 }],
  waitingCount: 1,
  workingCount: 1,
};

describe("glanceWork", () => {
  it("lists waiting chats, then working top-level chats, by the server's rule", () => {
    const work = glanceWork({
      server: SERVER,
      rows: [
        row("a", { status: "running" }),
        row("b", { status: "running", started_at: "2023-11-14T22:13:20Z" }),
        row("c", { status: "completed" }),
        row("d", { status: "running", parent: row("b").id }),
        row("e", { status: "queued", archived: true }),
        row("f"),
      ],
      records: [
        blocked("r1", "a", { kind: "permission" }),
        blocked("r2", "a"),
        blocked("r3", "f", { late: true }),
        { id: "r4", app: "agent", state: "working", chat: "c" },
      ],
    });

    expect(workPropsJson(work)).toEqual({
      server: SERVER,
      waiting: [{ chat: "a", title: "Chat a", kind: "permission" }],
      working: [{ chat: "b", title: "Chat b", since: 1_700_000_000 }],
      waitingCount: 1,
      workingCount: 1,
    });
  });

  it("counts a chat as working while anything below it does, and not once it asks", () => {
    const below = { status: "running", parent: "a" } as const;
    const glance = (rows: readonly ChatsRow[], records: readonly ActivityRecord[] = []) => {
      const { workingCount, waitingCount } = glanceWork({ server: SERVER, rows, records });

      return [workingCount, waitingCount];
    };

    expect(glance([row("a"), row("b", below)])).toEqual([1, 0]);
    expect(glance([row("a"), row("b", { ...below, retrying: true })])).toEqual([1, 0]);
    expect(
      glance([row("a")], [{ id: "a/task_1", app: "subagent", state: "working", chat: "a" }]),
    ).toEqual([1, 0]);
    expect(glance([row("a"), row("b", below)], [blocked("r1", "b")])).toEqual([0, 1]);
    expect(glance([row("a", { status: "running" })], [blocked("r1", "a", { late: true })])).toEqual(
      [1, 0],
    );
  });

  it("keeps three of each and counts them all", () => {
    const rows = ["1", "2", "3", "4", "5"].map((id) => row(id, { status: "running" }));
    const work = glanceWork({ server: SERVER, rows, records: [] });

    expect(work.working.map((chat) => chat.chat)).toEqual(["1", "2", "3"]);
    expect(work.workingCount).toBe(5);
  });
});

describe("tellStory", () => {
  it("leads with the chats that need the owner and counts the rest", () => {
    const story = tellStory({
      ...WORK,
      waiting: [
        { chat: "a", title: "A", kind: "question" },
        { chat: "b", title: "B", kind: undefined },
        { chat: "c", title: "C", kind: undefined },
      ],
      waitingCount: 4,
      workingCount: 2,
    });

    expect(story?.headline).toBe("4 need you");
    expect(story?.rest).toBe("+2 more \u00B7 +2 working");
    expect(story?.rows.map((entry) => [entry.title, entry.detail, entry.link])).toEqual([
      ["A", "Needs your answer", "host/server_1/chat/a"],
      ["B", undefined, "host/server_1/chat/b"],
    ]);
  });

  it("runs a clock for one working chat and tells nothing when all is idle", () => {
    expect(tellStory({ ...WORK, waiting: [], waitingCount: 0 })?.clock).toBe(1_700_000_000_000);
    expect(
      tellStory({ server: SERVER, waiting: [], working: [], waitingCount: 0, workingCount: 0 }),
    ).toBeUndefined();
  });
});

describe("WorkActivity", () => {
  it("renders the props with links into the server's chats", () => {
    const json = JSON.stringify(renderLiveActivityToJson(WorkActivity(WORK, ENVIRONMENT)));

    expect(json).toContain("1 needs you");
    expect(json).toContain("Fix the build");
    expect(json).toContain("Needs your approval");
    expect(json).toContain("host/server_1/chat/a");
  });

  it("bounds the timer and keeps the hero moon on the lock screen only", () => {
    const soloWorking: WorkProps = { ...WORK, waiting: [], waitingCount: 0 };
    const rendered = renderLiveActivityToJson(WorkActivity(soloWorking, ENVIRONMENT));
    const styles = rendered.s ?? [];

    expect(styles.every((style) => style !== null && typeof style === "object")).toBe(true);
    expect(styles).toContainEqual(expect.objectContaining({ ta: "right", w: 42, maxh: 18 }));

    const moonStyle = styles.findIndex((style) => style["w"] === 76);

    expect(JSON.stringify(rendered.ls)).toContain(`"s":${String(moonStyle)}`);
    expect(JSON.stringify(rendered.isl_exp_b)).not.toContain(`"s":${String(moonStyle)}`);

    const stale = renderLiveActivityToJson(
      WorkActivity(soloWorking, { ...ENVIRONMENT, isStale: true }),
    );

    expect(JSON.stringify(stale.isl_cmp_t)).toContain('"1"');
    expect(JSON.stringify(stale.isl_exp_t)).toContain("Not live");
  });

  it("renders nothing for props it can't read", () => {
    expect(WorkActivity({}, ENVIRONMENT)).toEqual({});
  });
});
