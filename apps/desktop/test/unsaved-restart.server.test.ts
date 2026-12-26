import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { open } from "@nyte-ai/sdk/connect";
import type { Connection } from "@nyte-ai/sdk/connect";
import { localSocket } from "@nyte-ai/sdk/server/node";
import { SERVER_START_MS, startServer } from "@nyte-ai/sdk/server/testing";
import type { TestServer } from "@nyte-ai/sdk/server/testing";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { temporaryFolder } from "./temporary-folder.ts";
import { holdText, keepUnsavedText } from "../src/renderer/editing/kept-text.ts";
import { keptFiles } from "../src/main/kept-files.ts";
import { setAsideLost } from "../src/main/set-aside.ts";
import { keepWhile } from "../src/main/unsaved-files.ts";

const POLL = { timeout: 20_000 };

const FILE = "one\ntwo\n";

const TYPED = "one\ntyped\ntwo\n";

let server: TestServer;
let root: string;
let links: Connection[] = [];

beforeAll(async () => {
  server = await startServer();
}, SERVER_START_MS);

afterAll(async () => {
  await server.stop();
});

beforeEach(() => {
  root = realpathSync(temporaryFolder("nyte-restart-"));
  vi.stubGlobal("window", new EventTarget());
});

afterEach(() => {
  for (const link of links) link.close();
  links = [];
  vi.unstubAllGlobals();
});

function startedAt(link: Connection): string | undefined {
  const state = link.state.get();

  return state.kind === "open" ? state.server.started_at : undefined;
}

async function connect(): Promise<Connection> {
  const link = open(localSocket(server.socket));

  links.push(link);
  await expect.poll(() => startedAt(link), POLL).toBeDefined();

  return link;
}

async function type(link: Connection, path: string, text = TYPED): Promise<void> {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), FILE);
  await link.call("documents.change", {
    folder: root,
    path,
    version: 1,
    changes: [{ text }],
  });
}

const read = (link: Connection, path: string) =>
  link.call("documents.read", { folder: root, path });

function kill(): void {
  const lock = readFileSync(join(dirname(server.socket), "nyte.db.lock"), "utf8");

  process.kill(Number.parseInt(lock, 10), "SIGKILL");
}

function window(link: Connection, files: ReturnType<typeof keptFiles>, onDrop?: () => void) {
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- an empty storage has no keys to ask for
  const storage = {} as Storage;

  return keepUnsavedText(link, {
    storage,
    locks: { request: (_name, work) => work() },
    app: {
      keptTexts: files.list,
      dropKeptText: async (id) => {
        await files.drop(id);
        onDrop?.();
      },
      setAsideText: () => Promise.reject(new Error("Every file is there.")),
    },
  });
}

test("text that the server has comes back, changed and dropped to the last moment", async () => {
  const link = await connect();

  for (const path of ["a.ts", "changed.ts", "dropped.ts", "gone/b.ts", "sub/c.ts"]) {
    await type(link, path);
  }
  await link.call("documents.change", {
    folder: root,
    path: "a.ts",
    version: 2,
    changes: [{ text: "the last word\n" }],
  });
  await link.call("documents.reload", { folder: root, path: "dropped.ts" });
  await server.restart();
  writeFileSync(join(root, "changed.ts"), "one\nagent\n");
  for (const folder of ["gone", "sub"]) rmSync(join(root, folder), { recursive: true });
  writeFileSync(join(root, "sub"), "now a file");

  const after = await connect();

  expect(await read(after, "a.ts")).toMatchObject({ text: "the last word\n", dirty: true });
  await expect.poll(() => read(after, "dropped.ts")).not.toHaveProperty("dirty");
  const opened = after.watch("documents.open", { folder: root, path: "changed.ts" });

  for await (const event of opened) {
    if (event.conflict !== true) continue;
    expect(event).toMatchObject({ dirty: true });
    break;
  }
  expect(await read(after, "changed.ts")).toMatchObject({ text: TYPED, conflict: true });

  const aside = vi.fn(async () => undefined);

  await server.restart();
  const last = await connect();

  await setAsideLost(last, aside);
  expect(aside).toHaveBeenCalledTimes(2);
  for (const path of ["gone/b.ts", "sub/c.ts"]) {
    expect(aside).toHaveBeenCalledWith({
      path: join(root, path),
      text: TYPED,
      why: "Its folder is gone.",
    });
  }
  const { documents = [] } = await last.call("server.work", {});

  expect(documents.map(({ path }) => path)).toEqual(
    ["a.ts", "changed.ts"].map((path) => join(root, path)),
  );
}, 60_000);

test("a stop while the last start still gives text back loses none of it", async () => {
  const link = await connect();
  const files = keptFiles(join(root, "unsaved-text"));
  const paths = Array.from({ length: 40 }, (_, index) => `${String(index)}.ts`);
  const state = link.state.get();
  const store = state.kind === "open" ? state.server.id : "";

  for (const path of paths) {
    writeFileSync(join(root, path), FILE);
    await files.keep({ folder: root, path, base: FILE, text: TYPED, store });
  }
  const first = Promise.withResolvers<void>();

  window(link, files, first.resolve);
  await first.promise;
  await server.restart();
  await expect.poll(async () => (await files.list()).length, POLL).toBe(0);
  for (const path of paths) expect(await read(link, path)).toMatchObject({ text: TYPED });
}, 60_000);

test("two windows' own text outlives a server killed before, during and after the stop", async () => {
  const long = "x".repeat(2_600_000);

  for (const when of ["before", "during", "after"] as const) {
    const link = await connect();
    const files = keptFiles(join(root, `unsaved-text-${when}`));
    const releases = ["one", "two"].map((name) => {
      const path = `${when}-${name}.ts`;

      writeFileSync(join(root, path), FILE);

      return holdText(() => ({ folder: root, path, base: FILE, text: `${name}\n${long}\n` }));
    });
    const tell = window(link, files);

    if (when === "before") kill();
    await keepWhile(
      {
        windows: async () => ({ texts: tell(), silent: false }),
        files,
        mayLose: () => Promise.reject(new Error("There is room.")),
      },
      async () => {
        if (when === "during") kill();

        return true;
      },
    );
    if (when === "after") kill();
    for (const release of releases) release();
    link.close();
    await server.restart();
    const next = await connect();

    window(next, files);
    await expect.poll(async () => (await files.list()).length, POLL).toBe(0);
    for (const name of ["one", "two"]) {
      expect((await read(next, `${when}-${name}.ts`)).text).toBe(`${name}\n${long}\n`);
    }
  }
}, 120_000);

test("a server killed after the start has the text of the last stop, and gives it once", async () => {
  const link = await connect();
  const paths = ["left.ts", "more.ts", "saved.ts", "dropped.ts"];

  for (const path of paths) await type(link, path);
  await server.restart();
  const files = keptFiles(join(root, "unsaved-text"));
  const running = await connect();
  const more = await read(running, "more.ts");
  const later = "one\ntyped more\ntwo\n";
  const at = { folder: root, path: "more.ts" };

  await running.call("documents.change", {
    ...at,
    version: more.version,
    changes: [{ text: later }],
  });
  await running.call("documents.save", { folder: root, path: "saved.ts" });
  await running.call("documents.reload", { folder: root, path: "dropped.ts" });
  const state = running.state.get();

  if (state.kind !== "open") throw new Error("The server went away.");
  const { id: store, unsaved_id } = state.server;

  for (const text of [TYPED, later]) {
    kill();
    await server.restart();
    const next = await connect();

    expect(await read(next, "left.ts")).toMatchObject({ text: TYPED, dirty: true });
    expect(await read(next, "saved.ts")).not.toHaveProperty("dirty");
    expect(await read(next, "dropped.ts")).toMatchObject({ text: FILE });
    expect((await read(next, "more.ts")).text).toBe(TYPED);
    if (text === TYPED) continue;
    for (let each = 0; each < 2; each += 1) {
      await files.keep({
        ...at,
        base: FILE,
        text,
        held: text,
        store,
        ...(unsaved_id !== undefined && { server: unsaved_id }),
        ...(more.kept !== undefined && { kept: more.kept }),
      });
    }
    window(next, files);
    await expect.poll(async () => (await files.list()).length, POLL).toBe(0);
    expect(await read(next, "more.ts")).toMatchObject({ text, dirty: true });
  }
}, 60_000);
