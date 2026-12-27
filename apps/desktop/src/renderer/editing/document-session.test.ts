import type { Connection } from "@nyte-ai/sdk/connect";
import { ServerError } from "@nyte-ai/sdk/server";
import type { Events, Params, Result } from "@nyte-ai/sdk/server";
import { afterEach, describe, expect, test, vi } from "vitest";
import { editorSettings } from "../lib/editor-settings.ts";
import { createDocumentSession, openDocument } from "./document-session.ts";
import type { DocumentOpening, DocumentState } from "./document-session.ts";

const stops: (() => void)[] = [];

afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  vi.useRealTimers();
});

type Read = Partial<Result<"documents.read">> & { version: number; text: string };

interface Answers {
  readonly change?: (params: Params<"documents.change">) => Promise<{ version: number }>;
  readonly read?: () => Read | Promise<Read>;
  readonly opening?: (connection: Connection) => { readonly opening: DocumentOpening };
}

function open(answers: Answers = {}) {
  const sent: Params<"documents.change">[] = [];
  const saves: unknown[] = [];
  const opened: string[] = [];
  const events: ((event: Events<"documents.open">) => void)[] = [];
  const queued: Events<"documents.open">[] = [];
  const ready = Promise.withResolvers<void>();
  const seen = Promise.withResolvers<void>();
  const dirty = Promise.withResolvers<void>();
  const states: DocumentState[] = [];
  const moved: string[] = [];
  const refused: string[] = [];
  const link: { state: unknown } = { state: { kind: "open", server: { started_at: "monday" } } };
  const stub = {
    state: { get: () => link.state },
    supports: () => true,
    async *watch(method: string, _params: unknown, call?: { signal?: AbortSignal }) {
      if (method === "documents.open") {
        opened.push(method);
        yield { version: 1, text: "# Notes\n\nOne\n", disk: "d" };
      }
      while (method === "documents.open" && call?.signal?.aborted !== true) {
        yield (
          queued.shift() ??
          (await new Promise<Events<"documents.open">>((resolve) => events.push(resolve)))
        );
      }
      await new Promise((resolve) => call?.signal?.addEventListener("abort", resolve));
    },
    call: (method: string, params: Params<"documents.change">) => {
      if (method === "documents.read" && answers.read !== undefined) {
        return Promise.resolve(answers.read());
      }
      if (method === "documents.save") {
        saves.push(params);

        return Promise.resolve({});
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
    onMoved: (path) => moved.push(path),
    onRefused: (cause) => refused.push(cause.message),
    onState: (state) => {
      states.push(state);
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
    saves,
    states,
    moved,
    refused,
    link,
    restart: (): void => {
      link.state = { kind: "open", server: { started_at: "tuesday" } };
    },
    ready: ready.promise,
    seen: seen.promise,
    dirty: dirty.promise,
    push: (event: Events<"documents.open">): void => {
      const waiting = events.shift();

      if (waiting === undefined) queued.push(event);
      else waiting(event);
    },
  };
}

test("edits to several runs of lines are sent last first, so each range holds", async () => {
  const { session, sent, ready } = open();

  await ready;
  session.edit("# Title\n\nOne!\n");
  await session.flush();

  expect(sent[0]?.changes.map((change) => change.range?.start.line)).toEqual([2, 0]);
});

test("a restarted server's document, numbered from 1 again, is taken when nothing is unsaved", async () => {
  const { session, sent, ready, push, restart } = open();

  await ready;
  session.edit("# Title\n\nOne\n");
  session.edit("# Title\n\nTwo\n");
  await session.flush();
  push({ version: 3, from: 3, disk: "saved" });
  const heard = Promise.withResolvers<string>();

  session.subscribe(() => heard.resolve(session.text()));
  restart();
  push({ version: 1, text: "# Title\n\nFrom disk\n", disk: "e" });

  expect(await heard.promise).toBe("# Title\n\nFrom disk\n");
  session.edit("# Title\n\nThree\n");
  await session.flush();
  expect(sent.at(-1)?.version).toBe(1);
});

test("unsaved text outlives a server restart: the window sends it to the new server", async () => {
  const resent = Promise.withResolvers<Params<"documents.change">>();
  let asked = 0;
  const { session, sent, ready, dirty, push, restart } = open({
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
  restart();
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

test("an edit counts as unsaved before the server has it", async () => {
  const answer = Promise.withResolvers<{ version: number }>();
  const { session, ready } = open({ change: () => answer.promise });

  await ready;
  expect(session.unsaved()).toBe(false);
  session.edit("# Notes\n\nTwo\n");
  expect(session.unsaved()).toBe(true);
  answer.resolve({ version: 2 });
  await session.flush();
  expect(session.unsaved()).toBe(false);
});

test("a file that changed while the server restarted is a conflict, and the text stays", async () => {
  const resent = Promise.withResolvers<Params<"documents.change">>();
  const { session, sent, states, ready, push, restart } = open({
    change: (params) => {
      if (params.base !== undefined) resent.resolve(params);

      return Promise.resolve({ version: params.version + 1 });
    },
  });

  await ready;
  session.edit("# Mine\n\nOne\n");
  await session.flush();
  push({ version: 2, from: 2, disk: "d", dirty: true, origin: sent[0]?.origin ?? "" });
  await expect.poll(() => states.at(-1)?.dirty).toBe(true);
  restart();
  push({ version: 1, text: "# Notes\n\nTheirs\n", disk: "e" });

  expect(await resent.promise).toMatchObject({ version: 1, base: "# Notes\n\nOne\n" });
  expect(session.text()).toBe("# Mine\n\nOne\n");
  await session.flush();
  session.edit("# Mine too\n\nOne\n");
  await session.flush();
  expect(sent.at(-1)?.base).toBeUndefined();
});

test("a file saved before the server restarted is the one its next edits are made from", async () => {
  const { session, sent, states, ready, push, restart } = open();

  await ready;
  session.edit("# Saved\n\nOne\n");
  await session.flush();
  push({ version: 2, from: 2, disk: "e" });
  await expect.poll(() => states.at(-1)?.disk).toBe("e");
  session.edit("# Saved\n\nMine\n");
  await session.flush();
  restart();
  push({ version: 1, text: "# Saved\n\nTheirs\n", disk: "f" });
  await expect.poll(() => sent.at(-1)?.base).toBe("# Saved\n\nOne\n");
});

test("a save is given up after ten seconds, and doesn't land when the server comes back", async () => {
  vi.useFakeTimers();
  const back = Promise.withResolvers<Read>();
  const { session, sent, saves, ready, link } = open({ read: () => back.promise });

  await ready;
  link.state = { kind: "away" };
  session.edit("# Notes\n\nMine\n");
  const saving = expect(session.save(false)).rejects.toThrow("Couldn't reach the Nyte server");

  await vi.advanceTimersByTimeAsync(10_000);
  await saving;
  back.resolve({ version: 1, text: "# Notes\n\nOne\n" });
  await session.flush();

  expect(sent.at(-1)?.changes).toMatchObject([{ text: "Mine\n" }]);
  expect(saves).toEqual([]);
});

test("a document goes where its file was moved", async () => {
  const { session, sent, ready, moved, push } = open({
    read: () => ({ version: 1, text: "# Notes\n\nOne\n", disk: "d" }),
  });

  await ready;
  push({ version: 1, from: 1, disk: "d", path: "docs/notes.md" });
  await expect.poll(() => moved).toEqual(["docs/notes.md"]);
  session.edit("# Notes\n\nMine\n");
  await session.flush();

  expect(sent.at(-1)?.path).toBe("docs/notes.md");
});

test("a text the server refuses is told once, until one is taken", async () => {
  let refusing = true;
  const { session, refused, ready } = open({
    change: ({ version }) =>
      refusing
        ? Promise.reject(new ServerError("bad_request", "The text is over 8 MB."))
        : Promise.resolve({ version: version + 1 }),
    read: () => ({ version: 1, text: "# Notes\n\nOne\n" }),
  });

  await ready;
  for (const text of ["a", "ab"]) {
    session.edit(text);
    await session.flush();
  }
  expect(refused).toEqual(["The text is over 8 MB."]);

  refusing = false;
  session.edit("abc");
  await session.flush();
  refusing = true;
  session.edit("abcd");
  await session.flush();
  expect(refused).toHaveLength(2);
});

test("a file that can't be read as text says so, and the text stays", async () => {
  const { session, states, ready, push } = open();

  await ready;
  push({ version: 1, from: 1, disk: "d", unreadable: "notes.md is a binary file, not text" });
  await expect.poll(() => states.at(-1)?.unreadable).toBe("notes.md is a binary file, not text");
  expect(session.text()).toBe("# Notes\n\nOne\n");
});

describe("auto save", () => {
  afterEach(() => {
    editorSettings.autoSave.set(false);
    editorSettings.autoSaveDelay.set(2000);
    editorSettings.formatOnSave.set(true);
  });

  async function typed(answers: Answers = {}) {
    vi.useFakeTimers();
    const document = open(answers);

    await document.ready;
    stops.push(document.session.autoSave(() => document.session.save(false)));

    return {
      ...document,
      type: async (text: string, event: Partial<Events<"documents.open">> = {}) => {
        document.session.edit(text);
        await document.session.flush();
        const version = document.sent.length + 1;

        document.push({
          version,
          from: version,
          disk: "d",
          dirty: true,
          origin: document.sent[0]?.origin ?? "",
          ...event,
        });
        await expect.poll(() => document.states.at(-1)?.dirty).toBe(true);
      },
    };
  }

  test("text held back by a conflict is saved once the conflict is settled, with no new edit", async () => {
    editorSettings.autoSave.set(true);
    const { type, push, saves, states } = await typed({
      read: () => ({ version: 3, text: "# Notes\n\nMine\n", dirty: true, disk: "e" }),
    });

    await type("# Notes\n\nMine\n", { disk: "e", conflict: true });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(saves).toEqual([]);

    push({ version: 3, from: 2, disk: "e", dirty: true, edits: [] });
    await expect.poll(() => states.at(-1)?.conflict).toBe(false);
    await vi.advanceTimersByTimeAsync(2000);

    expect(saves).toHaveLength(1);
  });

  test("saves once the text went unedited for the delay, and each edit starts the delay again", async () => {
    editorSettings.autoSave.set(true);
    editorSettings.autoSaveDelay.set(5000);
    const { saves, type } = await typed();

    await type("# Notes\n\nT\n");
    await vi.advanceTimersByTimeAsync(4000);
    await type("# Notes\n\nTwo\n");
    await vi.advanceTimersByTimeAsync(4000);
    expect(saves).toEqual([]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(saves).toHaveLength(1);
  });

  test("off, it never saves", async () => {
    const { saves, type } = await typed();

    await type("# Notes\n\nTwo\n");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(saves).toEqual([]);
  });

  test("it doesn't save over a file that changed on disk", async () => {
    editorSettings.autoSave.set(true);
    const { saves, type } = await typed();

    await type("# Notes\n\nTwo\n", { conflict: true, disk: "e" });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(saves).toEqual([]);
  });

  test("it formats as a save does, only while format on save is on", async () => {
    editorSettings.autoSave.set(true);
    const { saves, type } = await typed();

    await type("# Notes\n\nTwo\n");
    await vi.advanceTimersByTimeAsync(2000);
    editorSettings.formatOnSave.set(false);
    await type("# Notes\n\nThree\n");
    await vi.advanceTimersByTimeAsync(2000);
    expect(saves).toMatchObject([{ format: true }, {}]);
    expect(saves[1]).not.toHaveProperty("format");
  });
});

test("work on a version starts once the typed text is sent, and a conflict is read again, not repeated", async () => {
  const { session, sent, ready } = open({
    read: () => ({ version: 7, text: "# Notes\n\nMine\n", disk: "d", dirty: true }),
  });
  const versions: number[] = [];
  const refuse = (): Promise<never> =>
    session.atVersion(({ document }) => {
      versions.push(document);

      return Promise.reject(new ServerError("conflict", "It moved on"));
    });

  await ready;
  session.edit("# Notes\n\nMine\n");
  await expect(refuse()).rejects.toThrow("It moved on");
  expect(sent).toHaveLength(1);
  expect(versions).toEqual([2]);
  await session.flush();
  expect(versions).toEqual([2]);
  await expect(refuse()).rejects.toThrow("It moved on");
  expect(versions).toEqual([2, 7]);
});
