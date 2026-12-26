// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import type { Params } from "@nyte-ai/sdk/server";
import { beforeEach, expect, test } from "vitest";
import { createDocumentSession } from "./document-session.ts";
import { keepUnsavedText } from "./kept-text.ts";

const locks = { request: (_name: string, work: () => Promise<void>) => work() };
const at = { folder: "/repo", path: "a.ts" };

beforeEach(() => localStorage.clear());

test("a page tells the text that it alone has: none that the server has, all of it once that is gone", async () => {
  let state: object = { kind: "open", server: { id: "studio", started_at: "tuesday" } };
  const stub = {
    state: { get: () => state, subscribe: () => () => undefined },
    supports: () => true,
    async *watch(_method: string, { path }: Params<"documents.open">) {
      yield { version: 1, text: "mine\n", disk: "d" };
      yield { version: 2, text: "mine\n", disk: "d", dirty: path === "a.ts" };
      await new Promise(() => undefined);
    },
    call: () => new Promise(() => undefined),
  };
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the stream that a document follows
  const connection = stub as unknown as Connection;
  const typed = Promise.withResolvers<void>();
  const saved = Promise.withResolvers<void>();
  const closes = ["a.ts", "saved.ts"].map((path) =>
    createDocumentSession({
      connection,
      folder: "/repo",
      path,
      editor: () => undefined,
      onReady: () => undefined,
      onError: () => undefined,
      onState: ({ dirty }) => dirty && typed.resolve(),
      onClean: () => path === "saved.ts" && saved.resolve(),
    }).start(),
  );

  await Promise.all([typed.promise, saved.promise]);
  const tell = keepUnsavedText(connection, { locks });

  expect(tell()).toEqual([]);
  state = { kind: "away" };
  expect(tell()).toEqual([expect.objectContaining({ ...at, text: "mine\n", store: "studio" })]);
  window.dispatchEvent(new Event("pagehide"));
  const stored = Object.values(localStorage).map((text: string): unknown => JSON.parse(text));

  expect(stored).toEqual([expect.objectContaining({ ...at, text: "mine\n" })]);
  for (const close of closes) close();
});

test("a page that got a text before it knew the server doesn't take the text for its own", async () => {
  const dirty = { version: 4, text: "mine\n", disk: "d", dirty: true };
  const opened = Promise.withResolvers<void>();
  const ready = Promise.withResolvers<string>();
  let state: object = { kind: "connecting" };
  const stub = {
    state: { get: () => state, subscribe: () => () => undefined },
    supports: () => true,
    async *watch() {
      yield dirty;
      await new Promise(() => undefined);
    },
    call: async () => {
      await opened.promise;

      return dirty;
    },
  };
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the stream that a document follows
  const connection = stub as unknown as Connection;
  const session = createDocumentSession({
    connection,
    ...at,
    editor: () => undefined,
    onReady: ready.resolve,
    onError: ready.reject,
    onState: () => undefined,
  });
  const close = session.start();

  expect(await ready.promise).toBe("mine\n");
  state = { kind: "open", server: { id: "studio", unsaved_id: "texts" } };
  opened.resolve();
  await session.flush();
  expect(keepUnsavedText(connection, { locks })()).toEqual([]);
  state = { kind: "away" };
  expect(keepUnsavedText(connection, { locks })()).toEqual([
    expect.objectContaining({ held: "mine\n", server: "texts", text: "mine\n" }),
  ]);
  close();
});
