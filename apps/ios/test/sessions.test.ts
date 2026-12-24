import { expect, it } from "vitest";
import type { ActivityRecord, ChatsRow } from "@nyte-ai/sdk/server";
import { workInside } from "../src/inbox/sessions.ts";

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
