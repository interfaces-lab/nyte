import type { Connection } from "@nyte-ai/sdk/connect";
import { ServerError } from "@nyte-ai/sdk/server";
import type { Events, Params } from "@nyte-ai/sdk/server";
import { afterEach, expect, test } from "vitest";
import { createDocumentSession, openDocument } from "./document-session.ts";
import type { DocumentOpening } from "./document-session.ts";

const stops: (() => void)[] = [];

afterEach(() => {
  for (const stop of stops.splice(0)) stop();
});

interface Answers {
  readonly change?: (params: Params<"documents.change">) => Promise<{ version: number }>;
  readonly read?: () => { version: number; text: string };
  readonly opening?: (connection: Connection) => { readonly opening: DocumentOpening };
}

function open(answers: Answers = {}) {
  const sent: Params<"documents.change">[] = [];
  const opened: string[] = [];
  const events: ((event: Events<"documents.open">) => void)[] = [];
  const ready = Promise.withResolvers<void>();
  const seen = Promise.withResolvers<void>();
  const dirty = Promise.withResolvers<void>();
  const stub = {
    async *watch(method: string, _params: unknown, call?: { signal?: AbortSignal }) {
      if (method === "documents.open") {
        opened.push(method);
        yield { version: 1, text: "# Notes\n\nOne\n", disk: "d" };
      }
      while (method === "documents.open" && call?.signal?.aborted !== true) {
        yield await new Promise<Events<"documents.open">>((resolve) => events.push(resolve));
      }
      await new Promise((resolve) => call?.signal?.addEventListener("abort", resolve));
    },
    call: (method: string, params: Params<"documents.change">) => {
      if (method === "documents.read" && answers.read !== undefined) {
        return Promise.resolve(answers.read());
      }
      if (method !== "documents.change") return new Promise(() => undefined);
      sent.push(params);

      return answers.change?.(params) ?? Promise.resolve({ version: params.version + 1 });
    },
  };
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the watches and calls a document makes
  const connection = stub as unknown as Connection;
  const session = createDocumentSession({
    connection,
    folder: "/repo",
    path: "notes.md",
    editor: () => undefined,
    ...answers.opening?.(connection),
    onReady: () => ready.resolve(),
    onError: ready.reject,
    onState: (state) => {
      seen.resolve();
      if (state.dirty) dirty.resolve();
    },
  });
  const stop = session.start();

  stops.push(stop);

  return {
    session,
    stop,
    opened,
    sent,
    ready: ready.promise,
    seen: seen.promise,
    dirty: dirty.promise,
    push: (event: Events<"documents.open">) => events.shift()?.(event),
  };
}

test("edits to several runs of lines are sent last first, so each range holds", async () => {
  const { session, sent, ready } = open();

  await ready;
  session.edit("# Title\n\nOne!\n");
  await session.flush();

  expect(sent[0]?.changes.map((change) => change.range?.start.line)).toEqual([2, 0]);
});

test("a whole text from the server reaches the document's listeners", async () => {
  const { session, ready, push } = open();
  const heard = Promise.withResolvers<string>();

  await ready;
  session.subscribe(() => heard.resolve(session.text()));
  push({ version: 2, text: "# Changed\n", origin: "disk", disk: "e" });

  expect(await heard.promise).toBe("# Changed\n");
});

test("a restarted server's document, numbered from 1 again, is taken when nothing is unsaved", async () => {
  const { session, sent, ready, push } = open();

  await ready;
  session.edit("# Title\n\nOne\n");
  session.edit("# Title\n\nTwo\n");
  await session.flush();
  const heard = Promise.withResolvers<string>();

  session.subscribe(() => heard.resolve(session.text()));
  push({ version: 1, text: "# Title\n\nFrom disk\n", disk: "e" });

  expect(await heard.promise).toBe("# Title\n\nFrom disk\n");
  session.edit("# Title\n\nThree\n");
  await session.flush();
  expect(sent.at(-1)?.version).toBe(1);
});

test("unsaved text outlives a server restart: the window sends it to the new server", async () => {
  const resent = Promise.withResolvers<Params<"documents.change">>();
  let asked = 0;
  const { session, sent, ready, dirty, push } = open({
    change: (params) => {
      asked += 1;
      if (asked === 2) resent.resolve(params);

      return Promise.resolve({ version: params.version + 1 });
    },
  });

  await ready;
  session.edit("# Notes\n\nMine\n");
  await session.flush();
  push({ version: 2, from: 2, disk: "d", dirty: true, origin: sent[0]?.origin ?? "" });
  await dirty;
  push({ version: 1, text: "# Notes\n\nOne\n", disk: "d" });

  expect(await resent.promise).toMatchObject({ version: 1, changes: [{ text: "Mine\n" }] });
  expect(session.text()).toBe("# Notes\n\nMine\n");
});

test("text typed while the server restarts is sent again, not dropped for the server's", async () => {
  const { session, sent, ready } = open({
    change: ({ version }) =>
      version === 2
        ? Promise.reject(new ServerError("conflict", "notes.md is at version 1, not 2"))
        : Promise.resolve({ version: version + 1 }),
    read: () => ({ version: 1, text: "# Notes\n\nOne\n" }),
  });

  await ready;
  session.edit("# Notes\n\nOne!\n");
  await session.flush();
  session.edit("# Notes\n\nOne!!\n");
  await session.flush();

  expect(session.text()).toBe("# Notes\n\nOne!!\n");
  expect(sent.at(-1)).toMatchObject({ version: 1, changes: [{ text: "One!!\n" }] });
});

test("text typed while someone else edits other lines keeps both", async () => {
  let theirs = { version: 2, text: "# Theirs\n\nOne\n" };
  const { session, sent, ready } = open({
    change: ({ version }) =>
      version === theirs.version
        ? Promise.resolve({ version: version + 1 })
        : Promise.reject(new ServerError("conflict", "notes.md moved on")),
    read: () => theirs,
  });

  await ready;
  session.edit("# Notes\n\nMine\n");
  await session.flush();

  expect(session.text()).toBe("# Theirs\n\nMine\n");
  expect(sent.at(-1)).toMatchObject({ version: 2, changes: [{ text: "Mine\n" }] });

  theirs = { version: 4, text: "# Again\n\nMine\n" };
  session.edit("# Theirs\n\nMine too\n");
  await session.flush();

  expect(session.text()).toBe("# Again\n\nMine too\n");
});

test("an edit whose answer was lost is neither dropped nor made twice", async () => {
  let calls = 0;
  const { session, sent, ready } = open({
    change: ({ version }) => {
      calls += 1;

      return calls === 1
        ? Promise.reject(new ServerError("unknown", "The connection dropped."))
        : Promise.resolve({ version: version + 1 });
    },
    read: () => ({ version: 2, text: "# Notes\n\nOne\nTwo\n" }),
  });

  await ready;
  session.edit("# Notes\n\nOne\nTwo\n");
  session.edit("# Notes\n\nOne\nTwo\nThree\n");
  await session.flush();

  expect(session.text()).toBe("# Notes\n\nOne\nTwo\nThree\n");
  expect(sent.at(-1)).toMatchObject({ version: 2, changes: [{ text: "Three\n" }] });
});

test("a save says why the text didn't reach the server, and the text stays", async () => {
  const { session, ready } = open({
    change: () => Promise.reject(new ServerError("bad_request", "The text is over 8 MB.")),
    read: () => ({ version: 1, text: "# Notes\n\nOne\n" }),
  });

  await ready;
  session.edit("# Notes\n\nPasted\n");

  await expect(session.save(false)).rejects.toThrow("over 8 MB");
  expect(session.text()).toBe("# Notes\n\nPasted\n");
});

test("a document opened ahead of its view starts with the text, on one stream", async () => {
  const { session, opened, seen } = open({
    opening: (connection) => ({
      opening: openDocument(connection, { folder: "/repo", path: "notes.md" }),
    }),
  });

  await seen;

  expect(session.text()).toBe("# Notes\n\nOne\n");
  expect(opened).toHaveLength(1);
});

test("what was typed last is sent though its view closed", async () => {
  const held = Promise.withResolvers<{ version: number }>();
  const { session, sent, stop, ready } = open({
    change: ({ version }) => (version === 1 ? held.promise : Promise.resolve({ version: 3 })),
  });

  await ready;
  session.edit("# Notes\n\nOne!\n");
  session.edit("# Notes\n\nOne!!\n");
  stop();
  held.resolve({ version: 2 });
  await session.flush();

  expect(sent.map((call) => call.changes[0]?.text)).toEqual(["One!\n", "One!!\n"]);
});
