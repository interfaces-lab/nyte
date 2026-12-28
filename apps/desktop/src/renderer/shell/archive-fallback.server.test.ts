import { open } from "@nyte-ai/sdk/connect";
import { first } from "@nyte-ai/sdk/server";
import { localSocket } from "@nyte-ai/sdk/server/node";
import { SERVER_START_MS, startServer } from "@nyte-ai/sdk/server/testing";
import type { TestServer } from "@nyte-ai/sdk/server/testing";
import { afterAll, beforeAll, expect, test } from "vitest";
import { readDesk } from "../layout/desk-wire.ts";
import { listPanes } from "../layout/tree.ts";
import { createDeskStore } from "../layout/desk-store.ts";
import { createWindowLayout } from "./window-layout.ts";

let server: TestServer;

beforeAll(async () => {
  server = await startServer();
}, SERVER_START_MS);

afterAll(async () => {
  await server.stop();
});

test("a chat archived once the layout is flushed leaves its pane to the chat that replaced it", async () => {
  let ids = 0;
  const nextId = (): string => `archive-${String((ids += 1))}`;
  const connection = open(localSocket(server.socket));
  const store = createWindowLayout({
    openDesk: () =>
      createDeskStore({ connection, desk: "desk_archive", label: "Archive", createId: nextId }),
    createId: nextId,
  });
  let stop = (): void => undefined;
  const ready = new Promise<void>((resolve) => {
    stop = store.subscribe(() => {
      if (store.getSnapshot().status === "ready") resolve();
    });
  });
  const shown = `chat_${crypto.randomUUID()}`;
  const next = `chat_${crypto.randomUUID()}`;

  await connection.call("chats.create", { id: shown });
  await connection.call("chats.create", { id: next });
  await ready;
  store.dispatch({ kind: "open", place: { kind: "chat", chatId: shown } });
  await store.flushed();
  store.dispatch({ kind: "split", edge: "end" });
  store.dispatch((current) => ({ kind: "close-pane", pane: current.layout.focus[0] }));
  store.dispatch({ kind: "open", place: { kind: "chat", chatId: next } });
  await store.flushed();
  await connection.call("chats.archive", { chat: shown, archived: true });

  const { desks } = await first(connection, "desks.watch", {});
  const tabs = desks
    .filter((desk) => desk.id === "desk_archive")
    .flatMap((desk) => readDesk(desk).tabs);

  expect(tabs.map((tab) => listPanes(tab.layout.root).map((pane) => pane.content))).toEqual([
    [{ kind: "chat", chat: next }],
  ]);
  stop();
  connection.close();
});
