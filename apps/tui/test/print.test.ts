import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import type { ActivityRecord, ChatsChange, ChatsTurn, Method } from "@nyte-ai/sdk/server";
import type { ServerWebSocket } from "bun";
import { afterEach, expect, test } from "bun:test";

const CHAT = "chat_00000000-0000-7000-8000-000000000001";
const RUN = "run_00000000-0000-7000-8000-000000000001";
const AT = "2026-12-05T00:00:00Z";
const CLI = resolve(import.meta.dir, "../src/index.ts");
const INTERRUPT = "\u0003";

interface Call {
  readonly method: string;
  readonly params: Readonly<Record<string, unknown>>;
}

const cleanups: (() => void | Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).toReversed()) await cleanup();
});

function readRequest(bytes: Uint8Array): (Call & { readonly id: number }) | null {
  let at = 1;
  const varint = (): number => {
    let value = 0;

    for (let scale = 1; ; scale *= 128) {
      const byte = bytes[at++] ?? 0;
      value += (byte & 0x7f) * scale;
      if (byte < 0x80) return value;
    }
  };

  if (bytes[0] !== 1) return null;
  const id = varint();
  const length = varint();
  const method = new TextDecoder().decode(bytes.subarray(at, at + length));
  const json = new TextDecoder().decode(bytes.subarray(at + length));

  return { id, method, params: json === "" ? {} : JSON.parse(json) };
}

class FakeServer {
  readonly home = mkdtempSync("/tmp/nyte-print-");
  readonly calls: Call[] = [];
  readonly refusals = new Map<string, string>();
  private socket: ServerWebSocket<unknown> | null = null;
  private readonly watches = new Map<string, number>();
  private readonly latest = new Map<string, object>();
  private heard = Promise.withResolvers<void>();

  constructor() {
    mkdirSync(join(this.home, "server"));
    const server = Bun.serve({
      unix: join(this.home, "server", "nyte.sock"),
      fetch: (request, self) =>
        self.upgrade(request) ? undefined : new Response("", { status: 400 }),
      websocket: {
        open: (socket) => {
          this.socket = socket;
        },
        message: (_, data) => {
          if (typeof data !== "string") this.take(data);
        },
      },
    });

    cleanups.push(async () => {
      await server.stop(true);
      rmSync(this.home, { recursive: true, force: true });
    });
  }

  private take(data: Uint8Array): void {
    const request = readRequest(data);

    if (request === null) return;
    const { id, method, params } = request;
    this.calls.push({ method, params });

    if (method.endsWith(".watch")) {
      this.watches.set(method, id);
      const event = this.latest.get(method);

      if (event !== undefined) this.write({ id: String(id), type: "event", event });
    } else {
      const message = this.refusals.get(method);

      this.refusals.delete(method);
      this.write(
        message === undefined
          ? { id: String(id), type: "response", result: method === "server.version" ? VERSION : {} }
          : { id: String(id), type: "response", error: { code: "conflict", message } },
      );
    }
    this.heard.resolve();
    this.heard = Promise.withResolvers();
  }

  private write(frame: object): void {
    this.socket?.send(JSON.stringify(frame));
  }

  emit(method: "turns.watch" | "activity.watch", event: object): void {
    this.latest.set(method, event);
    const id = this.watches.get(method);

    if (id !== undefined) this.write({ id: String(id), type: "event", event });
  }

  stopping(): void {
    const error = { code: "canceled", message: "the server is stopping" };

    for (const id of this.watches.values()) {
      this.write({ id: String(id), type: "response", error });
    }
  }

  drop(): void {
    this.socket?.close();
  }

  async called(method: Method, count = 1): Promise<Call["params"]> {
    for (;;) {
      const call = this.calls.filter((one) => one.method === method)[count - 1];

      if (call !== undefined) return call.params;
      await this.heard.promise;
    }
  }
}

const VERSION = { id: "server_1", name: "fake", version: "0", home: "/home" };

function start(server: FakeServer, args: readonly string[], stdin?: "pipe") {
  let screen = "";
  let told = Promise.withResolvers<void>();
  const terminal =
    stdin === "pipe"
      ? undefined
      : new Bun.Terminal({
          cols: 80,
          rows: 24,
          data: (_, bytes) => {
            screen += new TextDecoder().decode(bytes);
            told.resolve();
            told = Promise.withResolvers();
          },
        });
  const child = Bun.spawn(["bun", CLI, "--home", server.home, "--print", "--chat", CHAT, ...args], {
    env: { ...process.env, CI: "", NYTE_EXECUTABLE: "" },
    ...(terminal === undefined
      ? { stdin: "pipe" as const, stdout: "pipe" as const, stderr: "pipe" as const }
      : { terminal }),
  });

  cleanups.push(async () => {
    child.kill("SIGKILL");
    await child.exited;
    terminal?.close();
  });

  return {
    child,
    type: (text: string): void => void terminal?.write(text),
    screen: (): string => screen,
    async shows(text: string): Promise<void> {
      while (!screen.includes(text)) await told.promise;
    },
  };
}

function chat(options: {
  readonly turn?: unknown;
  readonly status?: "running" | "completed" | "stopped";
  readonly waiting?: readonly unknown[];
}): ChatsChange {
  const { turn, status = "running", waiting = [] } = options;
  const turns: ChatsTurn[] =
    typeof turn === "string"
      ? [
          {
            id: turn,
            created_at: AT,
            sequence: "1",
            run: RUN,
            work: {},
            steps: [],
            ...(status === "completed"
              ? { answer: { id: turn, created_at: AT, sequence: "2", text: "All done." } }
              : {}),
          },
        ]
      : [];

  return {
    chat: { id: CHAT, title: "", held: false },
    read_through: "0",
    turns,
    runs: turns.length === 0 ? [] : [{ id: RUN, created_at: AT, status }],
    inbox: [],
    ...(waiting.length === 0 ? {} : { waiting: waiting.length, waiting_ids: waiting.map(String) }),
  };
}

const asks = (...ids: readonly string[]): { readonly records: readonly ActivityRecord[] } => ({
  records: ids.map((id) => ({
    id,
    app: "agent",
    state: "blocked",
    kind: "question",
    chat: CHAT,
    run: RUN,
    msg: `Question ${id}?`,
  })),
});

async function sends(server: FakeServer): Promise<unknown> {
  return (await server.called("chats.send"))["id"];
}

async function asking(server: FakeServer, ...ids: readonly string[]) {
  const run = start(server, ["Go"]);
  const sent = await sends(server);

  server.emit("turns.watch", chat({ turn: sent }));
  server.emit("activity.watch", asks(...ids));
  await run.shows(`Question ${ids[0] ?? ""}?`);
  await run.shows("Answer: ");

  return { run, sent };
}

test("a prompt answered elsewhere closes, the next one shows, and the command exits", async () => {
  const server = new FakeServer();
  const { run, sent } = await asking(server, "one");

  server.emit("activity.watch", asks("two"));
  await run.shows("Question two?");
  server.emit("turns.watch", chat({ turn: sent, status: "completed" }));

  expect(await run.child.exited).toBe(0);
  expect(run.screen()).toContain("All done.");
});

test("a hidden prompt answered elsewhere lets the command exit", async () => {
  const server = new FakeServer();
  const run = start(server, ["Go"]);
  const sent = await sends(server);

  server.emit("turns.watch", chat({ turn: sent }));
  server.emit("activity.watch", {
    records: asks("key").records.map((record) => ({ ...record, kind: "secret" })),
  });
  await run.shows("(hidden): ");
  server.emit("activity.watch", asks());
  server.emit("turns.watch", chat({ turn: sent, status: "completed" }));

  expect(await run.child.exited).toBe(0);
});

test("ctrl+c at a question stops the run", async () => {
  const server = new FakeServer();
  const { run, sent } = await asking(server, "one");

  run.type(INTERRUPT);

  expect(await server.called("runs.stop")).toMatchObject({ chat: CHAT, run: RUN });
  server.emit("turns.watch", chat({ turn: sent, status: "stopped" }));
  expect(await run.child.exited).toBe(130);
});

test("an answer the server refuses is told and the question is asked again", async () => {
  const server = new FakeServer();

  server.refusals.set("activity.act", "The question changed.");
  const { run, sent } = await asking(server, "one");

  run.type("yes\r");
  await run.shows("Couldn't send the answer: The question changed.");
  run.type("no\r");

  expect(await server.called("activity.act", 2)).toMatchObject({ id: "one", text: "no" });
  server.emit("turns.watch", chat({ turn: sent, status: "completed" }));
  expect(await run.child.exited).toBe(0);
});

test("a waiting message that is taken back ends the command", async () => {
  const server = new FakeServer();
  const run = start(server, ["Go"], "pipe");
  const sent = await sends(server);

  server.emit("turns.watch", chat({ waiting: [sent] }));
  await server.called("turns.watch");
  server.emit("turns.watch", chat({}));

  expect(await run.child.exited).toBe(1);
  expect(await new Response(run.child.stderr).text()).toContain(
    "The message was taken back before a run took it.",
  );
});

test("a message held behind a failure ends the command, and stays in the chat", async () => {
  const server = new FakeServer();
  const run = start(server, ["Go"], "pipe");
  const sent = await sends(server);
  const waiting = chat({ waiting: [sent] });

  server.emit("turns.watch", {
    ...waiting,
    chat: { ...waiting.chat, held: true },
    runs: [{ id: RUN, created_at: AT, ended_at: AT, status: "failed", failure: "quota" }],
  });

  expect(await run.child.exited).toBe(1);
  expect(await new Response(run.child.stderr).text()).toContain(
    "The message is queued. Held since the quota ran out.",
  );
  expect(server.calls.some(({ method }) => method === "inbox.remove")).toBe(false);
});

test("ctrl+c takes back a message that still waits", async () => {
  const server = new FakeServer();
  const run = start(server, ["--queue", "Go"], "pipe");
  const sent = await sends(server);

  await server.called("turns.watch");
  server.emit("turns.watch", chat({ waiting: [sent] }));
  run.child.kill("SIGINT");

  expect(await server.called("inbox.remove")).toEqual({ chat: CHAT, item: sent });
  server.emit("turns.watch", chat({}));
  expect(await run.child.exited).toBe(130);
});

test.each(["stops", "is lost"])("a server that %s says how to open the chat", async (how) => {
  const server = new FakeServer();
  const run = start(server, ["--json", "Go"], "pipe");
  const sent = await sends(server);

  server.emit("turns.watch", chat({ turn: sent }));
  await server.called("turns.watch");
  if (how === "stops") server.stopping();
  else server.drop();

  expect(await run.child.exited).toBe(1);
  expect(JSON.parse(await new Response(run.child.stderr).text())).toMatchObject({
    reason: "network_error",
    next: [{ argv: ["nyte", "--home", server.home, "--chat", CHAT] }],
  });
});

test.each(["stops", "is lost"])("a server that %s after ctrl+c exits with 130", async (how) => {
  const server = new FakeServer();
  const run = start(server, ["Go"], "pipe");
  const sent = await sends(server);

  await server.called("turns.watch");
  server.emit("turns.watch", chat({ turn: sent }));
  run.child.kill("SIGINT");
  await server.called("runs.stop");
  if (how === "stops") server.stopping();
  else server.drop();

  expect(await run.child.exited).toBe(130);
});

test("a long piped prompt keeps the characters split between two reads", async () => {
  const server = new FakeServer();
  const run = start(server, [], "pipe");
  const prompt = `n${"é".repeat(200_000)}`;

  await run.child.stdin?.write(prompt);
  await run.child.stdin?.end();

  expect((await server.called("chats.send"))["text"] === prompt).toBe(true);
});
