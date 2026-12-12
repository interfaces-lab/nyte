import { describe, expect, it } from "vitest";
import { renderLiveActivityToJson } from "@use-voltra/ios";
import type { LiveActivityEnvironment } from "@use-voltra/ios";
import type { ActivityRecord, ChatsRow } from "@nyte-ai/sdk/server";
import { glanceWork } from "../src/activity/activity-glance.ts";
import { tellStory } from "../src/activity/activity-story.ts";
import WorkActivity from "../src/activity/live-activity.tsx";
import { readWorkProps, workPropsJson } from "../src/activity/work-props.ts";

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

const PUSHED = {
  server: SERVER,
  waiting: [{ chat: "a", title: "Fix the build", kind: "permission" }],
  working: [{ chat: "b", title: "Write docs", since: 1_700_000_000 }],
  waiting_count: 1,
  working_count: 1,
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
      waiting_count: 1,
      working_count: 1,
    });
  });

  it("keeps three of each and counts them all", () => {
    const rows = ["1", "2", "3", "4", "5"].map((id) => row(id, { status: "running" }));
    const work = glanceWork({ server: SERVER, rows, records: [] });

    expect(work.working.map((chat) => chat.chat)).toEqual(["1", "2", "3"]);
    expect(work.workingCount).toBe(5);
  });
});

describe("readWorkProps", () => {
  it("reads the server's props and writes them back unchanged", () => {
    const work = readWorkProps(PUSHED);

    expect(work).toBeDefined();
    expect(work === undefined ? undefined : workPropsJson(work)).toEqual(PUSHED);
  });

  it("refuses props without a server or lists, and drops chats it can't read", () => {
    expect(readWorkProps({})).toBeUndefined();
    expect(readWorkProps({ server: SERVER, waiting: [] })).toBeUndefined();
    expect(
      readWorkProps({ server: SERVER, waiting: [{ chat: 1 }], working: [], waiting_count: 1 }),
    ).toEqual({ server: SERVER, waiting: [], working: [], waitingCount: 1, workingCount: 0 });
  });
});

describe("tellStory", () => {
  it("leads with the chats that need the owner and counts the rest", () => {
    const work = readWorkProps({
      ...PUSHED,
      waiting: [
        { chat: "a", title: "A", kind: "question" },
        { chat: "b", title: "B" },
        { chat: "c", title: "C" },
      ],
      waiting_count: 4,
      working_count: 2,
    });
    const story = work === undefined ? undefined : tellStory(work);

    expect(story?.headline).toBe("4 need you");
    expect(story?.rest).toBe("+2 more \u00B7 +2 working");
    expect(story?.rows.map((entry) => [entry.title, entry.detail, entry.link])).toEqual([
      ["A", "Needs your answer", "host/server_1/chat/a"],
      ["B", undefined, "host/server_1/chat/b"],
    ]);
  });

  it("runs a clock for one working chat and tells nothing when all is idle", () => {
    const work = readWorkProps({ ...PUSHED, waiting: [], waiting_count: 0 });

    expect(work === undefined ? undefined : tellStory(work)?.clock).toBe(1_700_000_000_000);
    expect(
      tellStory({ server: SERVER, waiting: [], working: [], waitingCount: 0, workingCount: 0 }),
    ).toBeUndefined();
  });
});

describe("WorkActivity", () => {
  it("renders the pushed props with links into the server's chats", () => {
    const json = JSON.stringify(renderLiveActivityToJson(WorkActivity(PUSHED, ENVIRONMENT)));

    expect(json).toContain("1 needs you");
    expect(json).toContain("Fix the build");
    expect(json).toContain("Needs your approval");
    expect(json).toContain("host/server_1/chat/a");
  });

  it("renders nothing for props it can't read", () => {
    expect(WorkActivity({}, ENVIRONMENT)).toEqual({});
  });
});
