import { expect, it, vi } from "vitest";
import type { ActivityRecord, ChatsRow } from "@nyte-ai/sdk/server";
import { sessionDetail, workInside } from "../src/inbox/sessions.ts";

const AT = "2026-01-01T00:00:00Z";

function row(id: string, extra: Partial<ChatsRow> = {}): ChatsRow {
  return { id, title: id, created_at: AT, updated_at: AT, sequence: "1", ...extra };
}

function working(app: string, chat: string): ActivityRecord {
  return { id: `${chat}/${app}`, app, state: "working", chat };
}

it("names what a chat and the chats below it have going", () => {
  const chat = row("chat", { status: "running" });
  const rows = [
    chat,
    row("other", { status: "running" }),
    row("reader", { status: "running", parent: "chat" }),
    row("writer", { status: "queued", parent: "reader" }),
    row("elsewhere", { status: "running", parent: "other" }),
  ];
  const records = [working("job", "reader"), working("subagent", "chat"), working("job", "other")];

  expect(workInside(chat, rows, records)).toBe("its reply, 2 subagents, 1 workflow and 1 command");
  expect(workInside(chat, [chat], [])).toBe("its reply");
  expect(workInside(row("chat"), [row("chat")], [])).toBe("");
});

it("says on a row's second line what the agent is doing or how it ended", () => {
  const editing = row("chat", {
    status: "running",
    folder: "/repo",
    activity: { kind: "tool", name: "edit", tool: { kind: "edit" }, input: { path: "/repo/a.ts" } },
  });

  expect(sessionDetail(row("chat"), "done")).toEqual({ text: "Done", tone: "tertiaryLabel" });
  expect(sessionDetail(row("chat", { status: "running" }), "working")).toEqual({
    text: "Working",
    tone: "secondaryLabel",
  });
  expect(sessionDetail(editing, "working").text).toBe("Editing a.ts");
  expect(sessionDetail(row("chat"), "retrying")).toEqual({ text: "Retrying", tone: "warningInk" });
});

it("shows the question a waiting chat asks, or what kind of answer it needs", () => {
  const ask = (extra: Partial<ActivityRecord>): ActivityRecord => ({
    id: "ask",
    app: "ask",
    state: "blocked",
    chat: "chat",
    ...extra,
  });
  const question = ask({ kind: "question", questions: [{ question: " Backfill orders too? " }] });

  expect(sessionDetail(row("chat"), "waiting", { ask: question })).toEqual({
    text: "Backfill orders too?",
    tone: "secondaryLabel",
  });
  expect(sessionDetail(row("chat"), "waiting", { ask: ask({ kind: "secret" }) }).text).toBe(
    "Needs a secret",
  );
  expect(
    sessionDetail(row("chat"), "waiting", { ask: ask({ kind: "secret", title: "Stripe key" }) })
      .text,
  ).toBe("Needs a secret: Stripe key");
  expect(
    sessionDetail(row("chat"), "waiting", { ask: ask({ kind: "permission", title: "Run rm?" }) })
      .text,
  ).toBe("Run rm?");
  expect(sessionDetail(row("chat"), "waiting", { ask: ask({}) }).text).toBe("Needs your answer");
  expect(sessionDetail(row("parent"), "waiting").text).toBe("A subagent needs you");
});

it("shows a failure in the error color and a lost host's last word", () => {
  const broke = row("chat", { status: "failed", error: "Tests failed:\n2 of 48" });
  const lost = { since: Date.parse(AT), now: Date.parse(AT) + 4 * 60_000 };

  expect(sessionDetail(broke, "failed")).toEqual({
    text: "Tests failed: 2 of 48",
    tone: "errorInk",
  });
  expect(sessionDetail(row("chat"), "failed").text).toBe("Failed");
  expect(sessionDetail(row("chat", { status: "running" }), "working", { lost }).text).toBe(
    "Last seen working \u00B7 4m",
  );
  expect(
    sessionDetail(row("chat"), "working", { lost: { since: lost.since, now: lost.since } }).text,
  ).toBe("Last seen working");
  expect(sessionDetail(row("chat"), "done", { lost }).text).toBe("Done");
});

it("dates an update over a week old without calling it ago where the day comes first", async () => {
  const { DateTimeFormat } = Intl;
  vi.spyOn(Intl, "DateTimeFormat").mockImplementation(function dayFirst(_locale, options) {
    return new DateTimeFormat("en-GB", options);
  });
  vi.resetModules();
  const { updatedLabel } = await import("../src/inbox/sessions.ts");
  vi.restoreAllMocks();
  const now = Date.UTC(2026, 8, 20, 12);

  expect(updatedLabel(Date.UTC(2026, 8, 5, 12), now, "Saved")).toBe("Saved 5 Sept");
  expect(updatedLabel(now - 3 * 60_000, now)).toBe("Updated 3m ago");
  expect(updatedLabel(now, now)).toBe("Updated just now");
});
