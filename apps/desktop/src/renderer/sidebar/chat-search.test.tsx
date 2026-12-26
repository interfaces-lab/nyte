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

test("a chat the sidebar hasn't loaded is found on the server, and an archived one says so", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  const asked: string[] = [];
  const findChats = (query: string): Promise<readonly ChatsRow[]> => {
    asked.push(query);

    return Promise.resolve([
      makeChat("c_loaded", { title: "Pager" }),
      makeChat("c_old", { title: "Old pager" }),
      makeChat("c_gone", { title: "Archived pager", archived: true }),
    ]);
  };

  await act(async () =>
    root.render(
      <ChatSearch
        open
        onOpenChange={() => undefined}
        chats={[makeChat("c_loaded", { title: "Pager" }), makeChat("c_other")]}
        findChats={findChats}
        mac
        onSelectChat={() => undefined}
        onNewChat={() => undefined}
        onOpenFolder={() => undefined}
      />,
    ),
  );
  const input = document.querySelector<HTMLInputElement>('input[aria-label="Search"]');

  if (input === null) throw new Error("no search field");
  await act(async () => {
    // oxlint-disable-next-line no-restricted-globals -- The prototype's setter types past React's value tracker, as a person would.
    Reflect.set(HTMLInputElement.prototype, "value", "pager", input);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await vi.waitFor(() => expect(asked).toEqual(["pager"]));
  });
  const options = [...document.querySelectorAll('[role="option"]')].map((row) => row.textContent);

  expect(options).toHaveLength(3);
  expect(options[1]).toContain("Old pager");
  expect(options[2]).toContain("Archived ·");
  await act(async () => root.unmount());
});
