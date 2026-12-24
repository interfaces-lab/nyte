// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { ChatsRow, IdChat } from "@nyte-ai/sdk/server";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import { ChatSearch } from "./chat-search.tsx";

const AT = "2026-12-11T10:00:00.000Z";

function makeChat(id: IdChat, overrides: Partial<ChatsRow> = {}): ChatsRow {
  return { id, title: id, created_at: AT, updated_at: AT, sequence: "1", ...overrides };
}

test("a result shows what works in the background, as its row in the sidebar does", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));

  await act(async () =>
    root.render(
      <ChatSearch
        open
        onOpenChange={() => undefined}
        chats={[
          makeChat("c_parent"),
          makeChat("c_child", { parent: "c_parent", status: "running" }),
          makeChat("c_job"),
          makeChat("c_idle"),
        ]}
        jobChatIds={new Set(["c_job"])}
        mac
        onSelectChat={() => undefined}
        onNewChat={() => undefined}
        onOpenFolder={() => undefined}
      />,
    ),
  );

  expect(document.querySelectorAll('[aria-label="Running in background"]')).toHaveLength(2);
  await act(async () => root.unmount());
});
