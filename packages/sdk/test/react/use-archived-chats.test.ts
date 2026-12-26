// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import type { Document } from "happy-dom";
import type { Connection } from "../../src/connect/index.ts";
import { useArchivedChats } from "../../src/react/use-chat-pages.ts";
import type { ChatPages } from "../../src/react/use-chat-pages.ts";

declare const document: Document;

test("a read of archived chats that fails says so, and reads the same page again when asked", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  let down = false;
  const call = vi.fn(async (_method: string, { before }: { before?: unknown }) => {
    if (down) throw new Error("the server is away");

    return before === undefined
      ? { chats: [{ id: "first", sequence: "2" }], more: true }
      : { chats: [{ id: "second", sequence: "1" }] };
  });
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- a stub of the one call the hook makes
  const connection = { call } as unknown as Connection;
  const root = createRoot(document.createElement("div"));
  let pages: ChatPages | undefined;
  const Archived = () => {
    pages = useArchivedChats(connection, true, "revision");

    return null;
  };
  const listed = () => pages?.rows?.map((row) => row.id);

  await act(async () => root.render(createElement(Archived)));
  expect(listed()).toEqual(["first"]);
  expect(pages?.retry).toBeUndefined();

  down = true;
  await act(async () => pages?.loadMore());
  expect(listed()).toEqual(["first"]);
  expect(pages).toMatchObject({ more: false, retry: expect.any(Function) });
  const calls = call.mock.calls.length;

  await act(async () => pages?.loadMore());
  expect(call).toHaveBeenCalledTimes(calls);

  down = false;
  await act(async () => pages?.retry?.());
  expect(listed()).toEqual(["first", "second"]);
  expect(pages?.retry).toBeUndefined();
  await act(async () => root.unmount());
});
