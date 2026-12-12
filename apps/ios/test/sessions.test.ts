import { describe, expect, it } from "vitest";
import type { ActivityRecord, ChatsRow, WorkspacesWorkspace } from "@nyte-ai/sdk/server";
import {
  chatMarks,
  foldersByActivity,
  sessionSummary,
  trayActivity,
} from "../src/inbox/sessions.ts";

function row(id: string, fields: Partial<ChatsRow> = {}): ChatsRow {
  return {
    id,
    title: id,
    created_at: "2026-12-12T10:00:00Z",
    updated_at: "2026-12-12T10:00:00Z",
    sequence: "1",
    ...fields,
  };
}

function folder(id: string, path: string): WorkspacesWorkspace {
  return { id, path, name: "", exists: true, git: true, trusted: true, chats: 0 };
}

const ASK: ActivityRecord = { id: "ask", app: "question", state: "blocked", chat: "asks" };

describe("chatMarks", () => {
  it("marks a row as the desktop sidebar does: asks, then subagents, then its own end", () => {
    const rows = [
      row("asks"),
      row("parent"),
      row("child", { parent: "parent", status: "running" }),
      row("failed", { status: "failed" }),
      row("done", { status: "completed" }),
    ];
    const marks = chatMarks(rows, [ASK]);

    expect(rows.map((chat) => [chat.id, marks(chat)])).toEqual([
      ["asks", "waiting"],
      ["parent", "background"],
      ["child", "working"],
      ["failed", "failed"],
      ["done", "done"],
    ]);
  });

  it("raises a parent to waiting when its subagent asks", () => {
    const rows = [row("parent"), row("asks", { parent: "parent" })];

    expect(chatMarks(rows, [ASK])(rows[0] ?? row("missing"))).toBe("waiting");
  });
});

describe("sessionSummary", () => {
  it("says work on a server that isn't live was last seen", () => {
    expect(sessionSummary(row("a", { status: "running" }), "working", true)).toEqual({
      title: "a",
      state: "stale",
      label: "Last seen working",
    });
  });
});

describe("trayActivity", () => {
  it("counts waiting root chats ahead of failures and work", () => {
    const rows = [
      row("asks"),
      row("failed", { status: "failed" }),
      row("run", { status: "running" }),
    ];

    expect(trayActivity(rows, chatMarks(rows, [ASK]))).toEqual({ status: "needsYou", waiting: 1 });
  });
});

describe("foldersByActivity", () => {
  it("places chats by folder path and ranks folders by urgency", () => {
    const folders = [folder("web", "/src/web"), folder("app", "/src/app"), folder("idle", "/x")];
    const rows = [
      row("web-1", { folder: "/src/web", status: "running" }),
      row("web-2", { folder: "/src/web/pkg", status: "running" }),
      row("app-1", { folder: "/src/app", status: "failed" }),
    ];
    const ranked = foldersByActivity(folders, rows, chatMarks(rows, []), false);

    expect(ranked.map(({ project, status, label }) => [project.id, status, label])).toEqual([
      ["app", "failed", "1 failed"],
      ["web", "working", "2 working"],
      ["idle", "neutral", "Idle"],
    ]);
  });
});
