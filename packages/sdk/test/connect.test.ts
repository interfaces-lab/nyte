import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import { attachmentUploadPath, open, uploadedFile } from "../src/connect/index.ts";
import type { Connection, Upload } from "../src/connect/index.ts";
import { first, ServerError } from "../src/server/client.ts";
import type { ChatsChange, IdChat, ServerSocket, StoreFile } from "../src/server/client.ts";
import { dial, fileOutbox, localSocket } from "../src/server/node.ts";
import { makeRepo, SERVER_START_MS, startServer } from "../src/server/testing.ts";
import type { TestServer } from "../src/server/testing.ts";

let rig: TestServer;
let scratch: string;

beforeAll(async () => {
  rig = await startServer();
  scratch = mkdtempSync(join(tmpdir(), "nyte-connect-"));
}, SERVER_START_MS);

afterAll(async () => {
  await rig.stop();
  rmSync(scratch, { recursive: true, force: true });
});

const POLL = { timeout: 3000, interval: 10 } as const;

function newChat(): IdChat {
  return `chat_${crypto.randomUUID()}`;
}

async function opened(connection: Connection): Promise<void> {
  await expect.poll(() => connection.state.get().kind, POLL).toBe("open");
}

function shows(event: ChatsChange, id: string): boolean {
  return event.turns.some((turn) => turn.id === id) || event.waiting_ids?.includes(id) === true;
}

interface Recorder {
  readonly events: ChatsChange[];
  next(wanted: (event: ChatsChange) => boolean): Promise<ChatsChange>;
  stop(): void;
}

function record(connection: Connection, chat: IdChat): Recorder {
  const events: ChatsChange[] = [];
  const waiters = new Set<{
    wanted: (event: ChatsChange) => boolean;
    found: (event: ChatsChange) => void;
  }>();
  const stop = new AbortController();

  void (async () => {
    for await (const event of connection.watch("turns.watch", { chat }, { signal: stop.signal })) {
      events.push(event);

      for (const waiter of waiters) {
        if (!waiter.wanted(event)) continue;
        waiters.delete(waiter);
        waiter.found(event);
      }
    }
  })().catch(() => undefined);

  return {
    events,
    next: (wanted) => new Promise((found) => waiters.add({ wanted, found })),
    stop: () => stop.abort(),
  };
}

test("a message starting a chat is sent, then stays listed as sent until discarded", async () => {
  const connection = open(localSocket(rig.socket));
  const chat = newChat();
  const id = connection.outbox.send({ chat, text: "hello", create: { title: "greeting" } });

  expect(connection.outbox.get()).toMatchObject([
    { id, state: "sending", create: { title: "greeting" } },
  ]);
  await expect.poll(() => connection.outbox.get()[0]?.state, POLL).toBe("sent");
  expect(connection.outbox.get()[0]?.create).toEqual({ title: "greeting" });

  const chatView = record(connection, chat);
  const shown = await chatView.next((event) => shows(event, id));

  expect(shown.chat?.title).toBe("greeting");
  expect(shown.turns?.find((turn) => turn.id === id)?.text).toBe("hello");
  connection.outbox.discard(id);
  expect(connection.outbox.get()).toEqual([]);
  chatView.stop();
  connection.close();
});

test("a connection says which side to update when the two are too far apart", async () => {
  const current = open(localSocket(rig.socket));
  const other = open(holdingServer().dial);

  await opened(current);
  await opened(other);
  expect(current.state.get()).toMatchObject({ fit: "fits" });
  expect(current.supports("chats.settle")).toBe(true);
  expect(other.state.get()).toMatchObject({ fit: "fits" });
  current.close();
  other.close();

  const newer = open(holdingServer({ revision: 1000, oldest_client: 1000 }).dial);

  await opened(newer);
  expect(newer.state.get()).toMatchObject({ fit: "update_client" });
  newer.close();
});

test("a call or param an older server lacks is refused here, and says why", async () => {
  const told: string[] = [];
  const connection = open(holdingServer().dial, { onUnsupported: (method) => told.push(method) });

  await opened(connection);
  expect(connection.supports("chats.settle")).toBe(false);
  expect(connection.supports("server.stop")).toBe(true);
  expect(connection.supports("server.stop", "if_safe")).toBe(false);

  const refused = { code: "unsupported", message: "This needs a newer Nyte server." };

  await expect(connection.call("chats.settle", { chat: newChat() })).rejects.toMatchObject(refused);
  await expect(connection.call("server.stop", { if_safe: true })).rejects.toMatchObject(refused);
  expect(told).toEqual(["chats.settle", "server.stop"]);
  connection.close();
});

test("a refused message stays in the outbox until discarded", async () => {
  const connection = open(localSocket(rig.socket));
  const id = connection.outbox.send({ chat: newChat(), text: "to a chat that doesn't exist" });

  await expect.poll(() => connection.outbox.get()[0]?.state, POLL).toBe("refused");
  const [refused] = connection.outbox.get();

  expect(refused?.state === "refused" && refused.error.code).toBe("not_found");
  connection.outbox.discard(id);
  expect(connection.outbox.get()).toEqual([]);
  connection.close();
});

test(
  "across a server restart a watch starts again from a snapshot and a message written meanwhile is sent",
  async () => {
    const connection = open(localSocket(rig.socket));
    const chat = newChat();

    await connection.call("chats.create", { id: chat, title: "survives" });
    const chatView = record(connection, chat);

    const fullView = (event: ChatsChange): boolean => event.chat.title === "survives";

    await chatView.next(fullView);
    const restarting = rig.restart();

    await expect.poll(() => connection.state.get().kind, POLL).toBe("away");
    const id = connection.outbox.send({ chat, text: "written while the server was down" });
    const again = chatView.next(fullView);

    await restarting;
    connection.wake();
    await again;
    await expect.poll(() => chatView.events.some((event) => shows(event, id)), POLL).toBe(true);
    expect(connection.outbox.get()).toMatchObject([{ id, state: "sent" }]);
    chatView.stop();
    connection.close();
  },
  SERVER_START_MS,
);

test("a message kept in a file outbox is sent by the next connection that opens it", async () => {
  const path = join(scratch, "outbox.json");
  const chat = newChat();
  const offline = open(
    () => {
      throw new Error("no network");
    },
    { outbox: fileOutbox(path) },
  );

  const id = offline.outbox.send({ chat, text: "kept on disk", create: {} });

  offline.close();

  const online = open(localSocket(rig.socket), { outbox: fileOutbox(path) });

  expect(online.outbox.get()).toMatchObject([{ id, state: "sending" }]);
  await expect.poll(() => online.outbox.get()[0]?.state, POLL).toBe("sent");
  expect(fileOutbox(path).load()).toEqual([]);
  const chatView = record(online, chat);

  await chatView.next((event) => shows(event, id));
  chatView.stop();
  online.close();
});

function socketUpload(socketPath: string, uploads: string[]): Upload {
  return ({ chat, file }) =>
    new Promise<StoreFile>((resolve, reject) => {
      uploads.push(file.name);
      const bytes = readFileSync(file.uri);
      const put = request(
        {
          socketPath,
          path: attachmentUploadPath({ chat, id: file.id, name: file.name }),
          method: "PUT",
          headers: { "content-length": bytes.byteLength },
        },
        (response) => {
          const chunks: Buffer[] = [];
          response.on("data", (chunk: Buffer) => chunks.push(chunk));
          response.on("end", () => {
            try {
              const text = Buffer.concat(chunks).toString("utf8");
              const body: unknown = text === "" ? undefined : JSON.parse(text);
              resolve(uploadedFile({ status: response.statusCode ?? 0, body }));
            } catch (cause) {
              reject(cause);
            }
          });
        },
      );
      put.on("error", reject);
      put.end(bytes);
    });
}

test("a message with a file written offline uploads the file once it connects, then sends naming it", async () => {
  const path = join(scratch, "outbox-files.json");
  const note = join(scratch, "note.txt");
  const chat = newChat();
  const uploads: string[] = [];
  writeFileSync(note, "kept for later");
  const offline = open(
    () => {
      throw new Error("no network");
    },
    { outbox: fileOutbox(path), upload: socketUpload(rig.socket, uploads) },
  );

  const id = offline.outbox.send({
    chat,
    text: "with a note",
    create: {},
    files: [{ kind: "local", name: "note.txt", uri: note }],
  });

  expect(offline.outbox.get()).toMatchObject([
    { id, state: "sending", files: [{ kind: "local", name: "note.txt", uri: note }] },
  ]);
  offline.close();
  expect(uploads).toEqual([]);

  const online = open(localSocket(rig.socket), {
    outbox: fileOutbox(path),
    upload: socketUpload(rig.socket, uploads),
  });

  await expect.poll(() => online.outbox.get()[0]?.state, POLL).toBe("sent");
  expect(uploads).toEqual(["note.txt"]);
  expect(online.outbox.get()[0]?.files).toMatchObject([
    { kind: "uploaded", file: { name: "note.txt", mime: expect.stringMatching(/^text\/plain/u) } },
  ]);
  expect(fileOutbox(path).load()).toEqual([]);
  const chatView = record(online, chat);
  const shown = await chatView.next((event) => shows(event, id));

  expect(shown.turns.find((turn) => turn.id === id)?.files).toMatchObject([
    { name: "note.txt", size: "kept for later".length },
  ]);
  chatView.stop();
  online.close();
});

test("an upload that lands is saved, so the next connection sends without uploading it again", async () => {
  const path = join(scratch, "outbox-landed.json");
  const note = join(scratch, "landed.txt");
  const chat = newChat();
  const uploads: string[] = [];
  writeFileSync(note, "landed");
  const fake = holdingServer();
  const first = open(fake.dial, {
    outbox: fileOutbox(path),
    upload: socketUpload(rig.socket, uploads),
  });

  first.outbox.send({
    chat,
    text: "the send never gets an answer",
    create: {},
    files: [{ kind: "local", name: "landed.txt", uri: note }],
  });
  await expect.poll(() => fileOutbox(path).load()[0]?.files?.[0]?.kind, POLL).toBe("uploaded");
  first.close();

  const second = open(localSocket(rig.socket), {
    outbox: fileOutbox(path),
    upload: socketUpload(rig.socket, uploads),
  });

  await expect.poll(() => second.outbox.get()[0]?.state, POLL).toBe("sent");
  expect(uploads).toEqual(["landed.txt"]);
  second.close();
});

test("an upload that doesn't reach the server is tried again; one the server refuses refuses the message", async () => {
  const fake = answeringServer();
  let tries = 0;
  const landed: StoreFile = { path: "/srv/a.png", name: "a.png", mime: "image/png", size: 1 };
  const connection = open(fake.dial, {
    upload: async ({ file }) => {
      if (file.name === "refused.bin") {
        throw new ServerError("bad_request", "an upload may be up to 100 MB");
      }
      tries += 1;
      if (tries < 3) throw new TypeError("Network request failed");
      return landed;
    },
  });

  const sent = connection.outbox.send({
    chat: newChat(),
    text: "try again",
    files: [{ kind: "local", name: "a.png", uri: "file:///a.png" }],
  });

  await expect.poll(() => connection.outbox.get()[0]?.state, POLL).toBe("sent");
  expect(tries).toBe(3);
  expect(fake.sent).toEqual([
    {
      method: "chats.send",
      params: expect.objectContaining({ id: sent, files: [{ path: "/srv/a.png" }] }),
    },
  ]);

  const refused = connection.outbox.send({
    chat: newChat(),
    text: "too big",
    files: [{ kind: "local", name: "refused.bin", uri: "file:///refused.bin" }],
  });

  await expect
    .poll(() => connection.outbox.get().find((item) => item.id === refused)?.state, POLL)
    .toBe("refused");
  const shown = connection.outbox.get().find((item) => item.id === refused);
  expect(shown?.state === "refused" && shown.error.code).toBe("bad_request");
  expect(fake.sent).toHaveLength(1);
  connection.close();
});

test("a message carrying a local file needs an upload; an uploaded file goes as it is", async () => {
  const fake = answeringServer();
  const connection = open(fake.dial);
  const file: StoreFile = { path: "/srv/b.txt", name: "b.txt", mime: "text/plain", size: 1 };

  expect(() =>
    connection.outbox.send({
      chat: newChat(),
      text: "no way to upload",
      files: [{ kind: "local", name: "b.txt", uri: "file:///b.txt" }],
    }),
  ).toThrow(/upload/u);
  expect(connection.outbox.get()).toEqual([]);

  connection.outbox.send({ chat: newChat(), text: "ready", files: [{ kind: "uploaded", file }] });
  await expect.poll(() => connection.outbox.get()[0]?.state, POLL).toBe("sent");
  expect(fake.sent[0]?.params).toMatchObject({ files: [{ path: "/srv/b.txt" }] });
  connection.close();
});

test("a server that doesn't know this device leaves the connection unpaired, and it stops trying", async () => {
  const dials: number[] = [];
  const fake = answeringServer({ denyVersion: true });
  const connection = open(() => {
    dials.push(dials.length);
    return fake.dial();
  });

  await expect.poll(() => connection.state.get().kind, POLL).toBe("refused");
  expect(connection.state.get()).toEqual({
    kind: "refused",
    reason: "unpaired",
    message: "this device isn't paired",
  });
  await expect(connection.call("chats.list", {})).rejects.toSatisfy(
    (cause) =>
      cause instanceof ServerError &&
      cause.code === "unavailable" &&
      cause.message === "this device isn't paired",
  );
  connection.wake();
  expect(dials).toEqual([0]);
  connection.close();
  expect(connection.state.get()).toEqual({ kind: "closed" });
});

test("a connection to another server than the one paired with is refused", async () => {
  const connection = open(localSocket(rig.socket), { server: "server_someone-else" });

  await expect(connection.call("server.version", {})).rejects.toSatisfy(
    (cause) => cause instanceof ServerError && cause.code === "unavailable",
  );
  await expect.poll(() => connection.state.get().kind, POLL).toBe("refused");
  connection.close();
});

test(
  "a connection opened with serving answers service callbacks and keeps serving after a server restart",
  async () => {
    const served: (readonly string[] | undefined)[] = [];
    const drawn: string[] = [];
    const baseDial = localSocket(rig.socket);
    const plain = open(
      (names) => {
        served.push(names);
        return baseDial(names);
      },
      { serving: { browser: undefined } },
    );

    await opened(plain);
    expect(served).toEqual([undefined]);
    plain.close();
    served.length = 0;

    const connection = open(
      (names) => {
        served.push(names);
        return baseDial(names);
      },
      {
        serving: {
          browser: {
            "browser.act": async ({ action, args }) => ({
              text: `${action} ${typeof args["url"] === "string" ? args["url"] : ""}`,
              page: "p1",
            }),
          },
          canvas: {
            "canvas.render": async ({ title }) => {
              drawn.push(title);
              return { height: 120 };
            },
          },
        },
      },
    );

    await opened(connection);
    expect(served).toEqual([["browser", "canvas"]]);

    const chat = newChat();
    await connection.call("chats.create", { id: chat });
    const run = `run_${crypto.randomUUID()}`;
    const engine1 = dial(rig.engineSocket);
    try {
      await expect(
        engine1.call("browser.act", {
          chat,
          run,
          action: "open",
          args: { url: "https://nyte.ai" },
        }),
      ).resolves.toEqual({ text: "open https://nyte.ai", page: "p1" });
      await expect(
        engine1.call("canvas.render", {
          chat,
          run,
          call: "c1",
          title: "chart",
          source: "export default () => null;",
        }),
      ).resolves.toMatchObject({ canvas: expect.any(String) });
      expect(drawn).toEqual(["chart"]);
    } finally {
      engine1.close();
    }

    const restarting = rig.restart();
    await expect.poll(() => connection.state.get().kind, POLL).toBe("away");
    await restarting;
    connection.wake();
    await opened(connection);

    expect(served.length).toBeGreaterThanOrEqual(2);
    expect(served.at(-1)).toEqual(["browser", "canvas"]);

    const engine2 = dial(rig.engineSocket);
    try {
      await expect(
        engine2.call("browser.act", {
          chat,
          run,
          action: "open",
          args: { url: "https://nyte.ai/after" },
        }),
      ).resolves.toEqual({ text: "open https://nyte.ai/after", page: "p1" });
      await expect(
        engine2.call("canvas.render", {
          chat,
          run,
          call: "c2",
          title: "table",
          source: "export default () => null;",
        }),
      ).resolves.toMatchObject({ canvas: expect.any(String) });
      expect(drawn).toEqual(["chart", "table"]);
    } finally {
      engine2.close();
    }

    connection.close();
  },
  SERVER_START_MS,
);

async function drain<T, R>(stream: AsyncIterable<T, R>): Promise<{ events: T[]; result: R }> {
  const events: T[] = [];
  const iterator = stream[Symbol.asyncIterator]();
  for (;;) {
    const next = await iterator.next();
    if (next.done) return { events, result: next.value };
    events.push(next.value);
  }
}

test("files.search returns its final truncated result through both Server.watch and Connection.watch", async () => {
  const repo = makeRepo();
  repo.write("a.txt", "needle one\n");
  repo.write("b.txt", "needle two\n");
  const connection = open(localSocket(rig.socket));

  try {
    await opened(connection);

    const limitedServer = await drain(
      rig.server.watch("files.search", { folder: repo.dir, query: "needle", limit: 1 }),
    );
    expect(limitedServer.events).toHaveLength(1);
    expect(limitedServer.result).toEqual({ truncated: true });

    const limitedConnection = await drain(
      connection.watch("files.search", { folder: repo.dir, query: "needle", limit: 1 }),
    );
    expect(limitedConnection.events).toHaveLength(1);
    expect(limitedConnection.result).toEqual({ truncated: true });

    const fullServer = await drain(
      rig.server.watch("files.search", { folder: repo.dir, query: "needle", limit: 10 }),
    );
    expect(fullServer.events).toHaveLength(2);
    expect(fullServer.result).toEqual({});
    expect(Boolean(fullServer.result?.truncated)).toBe(false);

    const fullConnection = await drain(
      connection.watch("files.search", { folder: repo.dir, query: "needle", limit: 10 }),
    );
    expect(fullConnection.events).toHaveLength(2);
    expect(fullConnection.result).toEqual({});
    expect(Boolean(fullConnection.result?.truncated)).toBe(false);
  } finally {
    connection.close();
    rmSync(repo.dir, { recursive: true, force: true });
  }
});

test("a stream the server refuses ends with its error instead of opening again", async () => {
  const connection = open(localSocket(rig.socket));

  await opened(connection);
  const events = connection.watch("turns.watch", { chat: newChat() })[Symbol.asyncIterator]();

  await expect(events.next()).rejects.toSatisfy(
    (cause) => cause instanceof ServerError && cause.code === "not_found",
  );
  connection.close();
});

type Listener = (event: { readonly data: unknown }) => void;

interface Listeners {
  readonly open: Listener[];
  readonly close: Listener[];
  readonly message: Listener[];
}

interface FakeServer {
  readonly dial: () => ServerSocket;
  readonly asked: string[];
  readonly bothAsked: Promise<void>;
  drop(): void;
  die(): void;
}

function holdingServer(
  api: { readonly revision?: number; readonly oldest_client?: number } = {},
): FakeServer {
  const asked: string[] = [];
  const bothAsked = Promise.withResolvers<void>();
  let sockets = 0;
  let dropCurrent = (): void => undefined;
  let killCurrent = (): void => undefined;

  return {
    asked,
    bothAsked: bothAsked.promise,
    drop: () => dropCurrent(),
    die: () => killCurrent(),
    dial() {
      const answersHeldCalls = sockets > 0;
      sockets += 1;
      const listeners: Listeners = { open: [], close: [], message: [] };
      let readyState = 0;
      let dead = false;
      const reply = (id: unknown, result: object): void => {
        for (const listener of listeners.message) {
          listener({ data: JSON.stringify({ type: "response", id, result }) });
        }
      };
      const socket: ServerSocket = {
        get readyState() {
          return readyState;
        },
        send(data) {
          if (dead) return;
          const frame: unknown = JSON.parse(String(data));

          if (typeof frame !== "object" || frame === null) return;
          if (!("method" in frame) || !("id" in frame)) return;
          const method = String(frame.method);

          if (method === "server.version") {
            reply(frame.id, {
              version: "fake",
              build: "fake",
              id: "server_fake",
              name: "fake",
              ...api,
            });

            return;
          }

          asked.push(method);

          if (asked.length === 2) bothAsked.resolve();

          if (answersHeldCalls) queueMicrotask(() => reply(frame.id, {}));
        },
        close() {
          if (readyState === 3 || dead) return;
          readyState = 3;

          for (const listener of listeners.close) listener({ data: null });
        },
        addEventListener(type: keyof Listeners, listener: Listener) {
          listeners[type].push(listener);
        },
      };

      dropCurrent = () => socket.close();
      killCurrent = () => {
        dead = true;
      };
      queueMicrotask(() => {
        readyState = 1;

        for (const listener of listeners.open) listener({ data: null });
      });

      return socket;
    },
  };
}

interface AnsweringServer {
  readonly dial: () => ServerSocket;
  readonly sent: { readonly method: string; readonly params: unknown }[];
}

function answeringServer(options: { readonly denyVersion?: boolean } = {}): AnsweringServer {
  const sent: { method: string; params: unknown }[] = [];

  return {
    sent,
    dial() {
      const listeners: Listeners = { open: [], close: [], message: [] };
      let readyState = 0;
      const answer = (frame: object): void => {
        for (const listener of listeners.message) listener({ data: JSON.stringify(frame) });
      };
      const socket: ServerSocket = {
        get readyState() {
          return readyState;
        },
        send(data) {
          const frame: unknown = JSON.parse(String(data));

          if (typeof frame !== "object" || frame === null) return;
          if (!("method" in frame) || !("id" in frame)) return;
          const method = String(frame.method);
          const id = frame.id;

          if (method === "server.version") {
            queueMicrotask(() =>
              answer(
                options.denyVersion === true
                  ? {
                      type: "response",
                      id,
                      error: { code: "denied", message: "this device isn't paired" },
                    }
                  : {
                      type: "response",
                      id,
                      result: { version: "fake", build: "fake", id: "server_fake", name: "fake" },
                    },
              ),
            );

            return;
          }
          sent.push({ method, params: "params" in frame ? frame.params : undefined });
          queueMicrotask(() => answer({ type: "response", id, result: {} }));
        },
        close() {
          if (readyState === 3) return;
          readyState = 3;

          for (const listener of listeners.close) listener({ data: null });
        },
        addEventListener(type: keyof Listeners, listener: Listener) {
          listeners[type].push(listener);
        },
      };

      queueMicrotask(() => {
        readyState = 1;

        for (const listener of listeners.open) listener({ data: null });
      });

      return socket;
    },
  };
}

test("a call the connection drops under is sent again only when the schema says it may be", async () => {
  const fake = holdingServer();
  const connection = open(fake.dial);
  const chat = newChat();

  await opened(connection);
  const move = connection.call("chats.move", { chat, entry: `entry_${crypto.randomUUID()}` });
  const send = connection.call("chats.send", {
    chat,
    id: `entry_${crypto.randomUUID()}`,
    text: "again",
  });

  await fake.bothAsked;
  fake.drop();

  await expect(move).rejects.toSatisfy(
    (cause) => cause instanceof ServerError && cause.code === "unknown",
  );
  await expect(send).resolves.toEqual({});
  expect(fake.asked).toEqual(["chats.move", "chats.send", "chats.send"]);
  connection.close();
});

test("a stream the connection drops under opens again only when the schema says it may", async () => {
  const fake = holdingServer();
  const connection = open(fake.dial);

  await opened(connection);
  const glances = connection.watch("models.watch", {})[Symbol.asyncIterator]();
  const claims = connection.watch("runs.claim", { wait: true })[Symbol.asyncIterator]();
  const nextGlance = glances.next();
  const nextClaim = claims.next();

  await fake.bothAsked;
  fake.drop();

  await expect(nextClaim).rejects.toSatisfy(
    (cause) => cause instanceof ServerError && cause.code === "unknown",
  );
  await expect(nextGlance).resolves.toMatchObject({ done: true });
  expect(fake.asked.toSorted()).toEqual(["models.watch", "models.watch", "runs.claim"]);
  connection.close();
});

afterEach(() => {
  vi.useRealTimers();
});

const PROBE_MS = 15_000;
const LONGEST_FIRST_RETRY_MS = 300;

test("a stream opens again when wake finds a server that stopped answering and never said it closed", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const fake = holdingServer();
  const connection = open(fake.dial);

  await opened(connection);
  const glances = connection.watch("models.watch", {})[Symbol.asyncIterator]();
  const nextGlance = glances.next();

  await vi.waitUntil(() => fake.asked.length === 1);
  fake.die();
  connection.wake();
  await vi.advanceTimersByTimeAsync(PROBE_MS + LONGEST_FIRST_RETRY_MS);

  await expect(nextGlance).resolves.toMatchObject({ done: true });
  expect(fake.asked).toEqual(["models.watch", "models.watch"]);
  connection.close();
});

test("closing leaves no timer behind to keep the process running", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const away = open(() => {
    throw new Error("no network");
  });
  const fake = holdingServer();
  const probing = open(fake.dial);

  await expect.poll(() => away.state.get().kind, POLL).toBe("away");
  await opened(probing);
  fake.die();
  probing.wake();
  away.close();
  probing.close();
  await vi.advanceTimersByTimeAsync(0);

  expect(vi.getTimerCount()).toBe(0);
});

test("reconnecting an idle turns.watch skips resending the unchanged snapshot and delivers the next change at once", async () => {
  const baseDial = localSocket(rig.socket);
  const sockets: ServerSocket[] = [];
  const redialed = Promise.withResolvers<void>();
  const connection = open((serve) => {
    const socket = baseDial(serve);
    sockets.push(socket);
    if (sockets.length === 2) redialed.resolve();
    return socket;
  });
  const chat = newChat();

  try {
    await opened(connection);
    await connection.call("chats.create", { id: chat, title: "idle reconnect" });
    const chatView = record(connection, chat);
    try {
      const first = await chatView.next((event) => event.chat.title === "idle reconnect");
      expect(first.sequence).toBeTruthy();
      expect(chatView.events).toHaveLength(1);

      sockets.at(-1)?.close();
      await expect.poll(() => connection.state.get().kind, POLL).toBe("away");
      connection.wake();
      await redialed.promise;
      await opened(connection);
      await connection.call("server.version", {});
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(chatView.events).toHaveLength(1);

      const entryId = `entry_${crypto.randomUUID()}`;
      const arrived = chatView.next((event) => shows(event, entryId));
      await rig.server.call("chats.send", { chat, id: entryId, text: "wakes the idle watch" });
      const updated = await arrived;
      expect(updated.sequence).not.toBe(first.sequence);
      expect(chatView.events).toHaveLength(2);
    } finally {
      chatView.stop();
    }
  } finally {
    connection.close();
  }
});

test("a turns.watch after the sequence a parked feed holds sends nothing until the chat moves, and ends when the chat is deleted", async () => {
  const connection = open(localSocket(rig.socket));
  const chat = newChat();

  try {
    await opened(connection);
    await connection.call("chats.create", { id: chat, title: "parked" });
    const held = await first(connection, "turns.watch", { chat });
    const quiet = connection
      .watch("turns.watch", { chat, after: held.sequence })
      [Symbol.asyncIterator]();
    const heard = quiet.next();
    await connection.call("chats.update", { chat, title: "moved" });
    const moved = await heard;
    expect(moved.done === true ? undefined : moved.value.chat.title).toBe("moved");
    await quiet.return?.();

    const now = await first(connection, "turns.watch", { chat });
    const parked = connection
      .watch("turns.watch", { chat, after: now.sequence })
      [Symbol.asyncIterator]();
    const ended = parked.next().then(
      (step) => (step.done === true ? "ended" : "sent"),
      () => "failed",
    );
    await connection.call("chats.delete", { chat });
    expect(await ended).not.toBe("sent");
  } finally {
    connection.close();
  }
});
