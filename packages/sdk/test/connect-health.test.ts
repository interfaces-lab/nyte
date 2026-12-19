import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { open, webSocketDial } from "../src/connect/index.ts";
import type { ConnectionState, WebSocketLike } from "../src/connect/index.ts";
import type { ServerSocket } from "../src/server/client.ts";

type Listener = (event: { readonly data: unknown }) => void;

interface Request {
  readonly id: string;
  readonly method: string;
  readonly params: unknown;
}

interface FakeSocket extends ServerSocket {
  readonly requests: Request[];
  answer(id: string, result: object): void;
  emit(id: string, event: object): void;
}

interface FakeHost {
  readonly sockets: FakeSocket[];
  readonly dialledAt: number[];
  reachable: boolean;
  opens: boolean;
  reply: (socket: FakeSocket, request: Request) => void;
  readonly dial: () => ServerSocket;
}

const INFO = { version: "fake", build: "fake", id: "server_fake", name: "fake" };

function fakeHost(): FakeHost {
  const host: FakeHost = {
    sockets: [],
    dialledAt: [],
    reachable: true,
    opens: true,
    reply: (socket, request) => {
      if (request.method.endsWith(".watch")) return;
      socket.answer(request.id, request.method === "server.version" ? INFO : {});
    },
    dial: () => {
      const listeners: Record<"open" | "close" | "message", Listener[]> = {
        open: [],
        close: [],
        message: [],
      };
      let readyState = 0;
      const socket: FakeSocket = {
        requests: [],
        get readyState() {
          return readyState;
        },
        send(data) {
          const frame: unknown = JSON.parse(String(data));
          if (typeof frame !== "object" || frame === null) return;
          if (!("method" in frame) || !("id" in frame)) return;
          const request = {
            id: String(frame.id),
            method: String(frame.method),
            params: "params" in frame ? frame.params : undefined,
          };
          socket.requests.push(request);
          queueMicrotask(() => host.reply(socket, request));
        },
        close() {
          if (readyState === 3) return;
          readyState = 3;
          for (const listener of listeners.close) listener({ data: null });
        },
        addEventListener(type: keyof typeof listeners, listener: Listener) {
          listeners[type].push(listener);
        },
        answer(id, result) {
          if (readyState !== 1) return;
          const data = JSON.stringify({ type: "response", id, result });
          for (const listener of listeners.message) listener({ data });
        },
        emit(id, event) {
          if (readyState !== 1) return;
          const data = JSON.stringify({ type: "event", id, event });
          for (const listener of listeners.message) listener({ data });
        },
      };
      host.sockets.push(socket);
      host.dialledAt.push(Date.now());
      const { reachable, opens } = host;
      queueMicrotask(() => {
        if (!reachable) return socket.close();
        if (!opens) return;
        readyState = 1;
        for (const listener of listeners.open) listener({ data: null });
      });
      return socket;
    },
  };
  return host;
}

const tick = (ms = 0): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);
const asked = (socket: FakeSocket | undefined, method: string): number =>
  socket?.requests.filter((request) => request.method === method).length ?? 0;
const states = (sockets: FakeSocket[]): number[] => sockets.map((socket) => socket.readyState);
const suspend = (ms: number): void => {
  vi.setSystemTime(Date.now() + ms);
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
});

afterEach(() => {
  vi.useRealTimers();
});

test("a server that closes each connection soon after it opens is dialled less and less often, and never given up on", async () => {
  const host = fakeHost();
  host.reply = (socket, request) => {
    socket.answer(request.id, INFO);
    setTimeout(() => socket.close(), 30);
  };
  const connection = open(host.dial);
  const unstableAtDial: number[] = [];
  connection.state.subscribe(() => {
    const now = connection.state.get();
    if (now.kind === "away" && now.unstable) unstableAtDial.push(host.sockets.length);
  });

  await tick(10_000);
  const gaps = host.dialledAt.slice(1).map((at, index) => at - (host.dialledAt[index] ?? 0));

  expect(host.sockets.length).toBeLessThanOrEqual(6);
  expect(gaps).toEqual(gaps.toSorted((a, b) => a - b));
  expect(unstableAtDial[0]).toBe(3);
  expect(connection.state.get()).toMatchObject({ kind: "away", unstable: true });

  await tick(50_000);
  expect(host.sockets.length).toBeLessThanOrEqual(12);
  for (let minute = 0; minute < 5; minute += 1) {
    const before = host.sockets.length;
    await tick(60_000);
    expect(host.sockets.length - before).toBeGreaterThanOrEqual(1);
    expect(host.sockets.length - before).toBeLessThanOrEqual(12);
  }
  connection.close();
});

test("while unstable, a stream of wakes buys one dial at once, not a way around the wait", async () => {
  const host = fakeHost();
  host.reply = (socket, request) => {
    socket.answer(request.id, INFO);
    setTimeout(() => socket.close(), 30);
  };
  const connection = open(host.dial);

  await tick(10_000);
  expect(connection.state.get()).toMatchObject({ kind: "away", unstable: true });
  const before = host.sockets.length;
  for (let wake = 0; wake < 10; wake += 1) {
    connection.wake();
    await tick(100);
  }
  expect(host.sockets).toHaveLength(before + 1);
  expect(connection.state.get()).toMatchObject({ kind: "away", unstable: true });
  connection.close();
});

test("a drop before the connection carried traffic for 5 s waits to dial again; a drop after redials at once and is back within a second", async () => {
  const host = fakeHost();
  const connection = open(host.dial);

  await tick();
  expect(connection.state.get().kind).toBe("open");
  await tick(1000);
  host.sockets[0]?.close();
  await tick();
  expect(host.sockets).toHaveLength(1);
  await tick(300);
  expect(host.sockets).toHaveLength(2);
  expect(connection.state.get().kind).toBe("open");

  await tick(5000);
  host.sockets[1]?.close();
  await tick();
  expect(host.sockets).toHaveLength(2);
  await tick(600);
  expect(connection.state.get().kind).toBe("open");

  await connection.call("chats.list", {});
  await tick(5000);
  host.reachable = false;
  host.sockets[2]?.close();
  await tick();
  expect(host.sockets).toHaveLength(4);
  await tick(599);
  host.reachable = true;
  await tick(401);
  expect(connection.state.get().kind).toBe("open");
  connection.close();
});

test("a dial that never opens is given up after 15 s and tried again", async () => {
  const host = fakeHost();
  host.opens = false;
  const connection = open(host.dial);

  await tick(14_999);
  expect(host.sockets.map((socket) => socket.readyState)).toEqual([0]);
  await tick(1);
  expect(host.sockets.map((socket) => socket.readyState)).toEqual([3]);
  await tick(300);
  expect(host.sockets).toHaveLength(2);
  connection.close();
});

test("a wake gives up on a dial pending more than 5 s, which a slow relayed handshake stays under, and dials again", async () => {
  const host = fakeHost();
  host.opens = false;
  const connection = open(host.dial);

  await tick(4900);
  connection.wake();
  await tick();
  expect(host.sockets).toHaveLength(1);
  await tick(200);
  connection.wake();
  await tick();
  expect(host.sockets.map((socket) => socket.readyState)).toEqual([3, 0]);
  connection.close();
});

test("closing during a dial leaves no socket open and no timer behind", async () => {
  const host = fakeHost();
  host.opens = false;
  const connection = open(host.dial);

  await tick(100);
  connection.close();
  await tick();
  expect(host.sockets.map((socket) => socket.readyState)).toEqual([3]);
  expect(vi.getTimerCount()).toBe(0);
});

test("a socket that closes in the turn it answers server.version is never reported open", async () => {
  const host = fakeHost();
  host.reply = (socket, request) => {
    socket.answer(request.id, INFO);
    socket.close();
  };
  const connection = open(host.dial);
  const kinds: ConnectionState["kind"][] = [];
  connection.state.subscribe(() => kinds.push(connection.state.get().kind));

  await tick(2000);
  expect(kinds).not.toContain("open");
  expect(host.sockets.length).toBeGreaterThan(1);
  connection.close();
});

test("failed dials while away tell state subscribers once, and retry says when the next is due", async () => {
  const host = fakeHost();
  host.reachable = false;
  const lost = Date.now();
  const connection = open(host.dial);
  let changes = 0;
  connection.state.subscribe(() => {
    changes += 1;
  });

  await tick(10_000);
  expect(host.sockets.length).toBeGreaterThanOrEqual(5);
  expect(changes).toBe(1);
  expect(connection.state.get()).toMatchObject({ kind: "away", since: lost, unstable: false });
  expect(connection.retry.get()).toBeGreaterThan(Date.now());

  host.reachable = true;
  await tick(5000);
  expect(connection.state.get().kind).toBe("open");
  expect(changes).toBe(2);
  expect(connection.retry.get()).toBeUndefined();
  connection.close();
});

test("wakes in a row send one probe, a quiet wake sends none, and a late probe spares a connection that heard from the server since", async () => {
  const host = fakeHost();
  host.reply = (socket, request) => {
    if (request.method !== "server.version") return socket.answer(request.id, {});
    if (asked(socket, "server.version") === 1) socket.answer(request.id, INFO);
  };
  const connection = open(host.dial);

  await tick(2000);
  for (let wake = 0; wake < 10; wake += 1) connection.wake();
  await tick();
  expect(asked(host.sockets[0], "server.version")).toBe(2);

  await tick(100);
  await connection.call("chats.list", {});
  await tick(15_000);
  expect(connection.state.get().kind).toBe("open");
  expect(host.sockets).toHaveLength(1);

  await connection.call("chats.list", {});
  connection.wake();
  await tick();
  expect(asked(host.sockets[0], "server.version")).toBe(2);
  await tick(1000);
  connection.wake();
  await tick();
  expect(asked(host.sockets[0], "server.version")).toBe(3);
  connection.close();
});

test("a caller stops waiting for the connection when its own signal aborts", async () => {
  const host = fakeHost();
  host.reachable = false;
  const connection = open(host.dial);
  const stop = new AbortController();
  const listing = connection.call("chats.list", {}, { signal: stop.signal });
  const glances = connection.watch("models.watch", {}, { signal: stop.signal });
  const glance = glances[Symbol.asyncIterator]().next();

  await tick(100);
  stop.abort(new Error("left the screen"));
  await expect(listing).rejects.toThrow("left the screen");
  await expect(glance).resolves.toEqual({ done: true, value: undefined });
  connection.close();
});

test("across drops each queued message is answered once and a stream opens once per connection", async () => {
  const host = fakeHost();
  const answered: unknown[] = [];
  host.reply = (socket, request) => {
    if (request.method === "models.watch") return;
    if (request.method === "chats.send") {
      if (socket === host.sockets[0]) return;
      answered.push(request.params);
    }
    socket.answer(request.id, request.method === "server.version" ? INFO : {});
  };
  const connection = open(host.dial);
  const stop = new AbortController();
  const chat = `chat_${crypto.randomUUID()}`;

  await tick();
  void connection.watch("models.watch", {}, { signal: stop.signal })[Symbol.asyncIterator]().next();
  const first = connection.outbox.send({ chat, text: "in flight at the drop" });
  await tick(1000);
  host.sockets[0]?.close();
  const second = connection.outbox.send({ chat, text: "written while away" });
  await tick(300);
  await tick(1000);
  host.sockets[1]?.close();
  const third = connection.outbox.send({ chat, text: "written while away again" });
  await tick(600);

  expect(host.sockets.map((socket) => asked(socket, "models.watch"))).toEqual([1, 1, 1]);
  expect(answered).toMatchObject([{ id: first }, { id: second }, { id: third }]);
  expect(connection.outbox.get().map((item) => [item.id, item.state])).toEqual([
    [first, "sent"],
    [second, "sent"],
    [third, "sent"],
  ]);
  stop.abort();
  connection.close();
});

test("a message discarded while the connection is away isn't sent when it comes back, and the next one is", async () => {
  const host = fakeHost();
  host.reachable = false;
  const connection = open(host.dial);
  const chat = `chat_${crypto.randomUUID()}`;

  await tick();
  const discarded = connection.outbox.send({ chat, text: "taken back while away" });
  const kept = connection.outbox.send({ chat, text: "still wanted" });
  await tick();
  connection.outbox.discard(discarded);
  host.reachable = true;
  await tick(6000);

  expect(connection.state.get().kind).toBe("open");
  const sent = host.sockets.flatMap((socket) =>
    socket.requests.filter((request) => request.method === "chats.send"),
  );
  expect(sent).toMatchObject([{ params: { id: kept } }]);
  expect(connection.outbox.get().map((item) => [item.id, item.state])).toEqual([[kept, "sent"]]);
  connection.close();
});

test("a message discarded while its chat is being created isn't sent once the chat is", async () => {
  const host = fakeHost();
  const creates: (() => void)[] = [];
  host.reply = (socket, request) => {
    if (request.method === "chats.create") {
      creates.push(() => socket.answer(request.id, {}));
      return;
    }
    socket.answer(request.id, request.method === "server.version" ? INFO : {});
  };
  const connection = open(host.dial);
  const chat = `chat_${crypto.randomUUID()}`;

  await tick();
  const id = connection.outbox.send({ chat, text: "never mind", create: { title: "draft" } });
  await tick();
  expect(asked(host.sockets[0], "chats.create")).toBe(1);
  connection.outbox.discard(id);
  for (const answer of creates) answer();
  await tick(1000);

  expect(asked(host.sockets[0], "chats.send")).toBe(0);
  expect(connection.outbox.get()).toEqual([]);
  connection.close();
});

test("a dial waits on ready with no socket, deadline, backoff or new state, and goes at once when it resolves", async () => {
  const host = fakeHost();
  const ready = Promise.withResolvers<void>();
  const connection = open(host.dial, { ready: () => ready.promise });
  let changes = 0;
  connection.state.subscribe(() => {
    changes += 1;
  });

  await tick(20_000);
  expect(host.sockets).toHaveLength(0);
  expect(vi.getTimerCount()).toBe(0);
  expect(changes).toBe(0);
  expect(connection.state.get().kind).toBe("connecting");

  ready.resolve();
  await tick();
  expect(host.sockets).toHaveLength(1);
  expect(connection.state.get().kind).toBe("open");
  connection.close();
});

test("a wake while a dial waits on ready doesn't skip the backoff after it", async () => {
  const host = fakeHost();
  host.reachable = false;
  const ready = Promise.withResolvers<void>();
  const connection = open(host.dial, { ready: () => ready.promise });

  await tick(1000);
  connection.wake();
  ready.resolve();
  await tick();
  expect(host.sockets).toHaveLength(1);
  await tick(150);
  expect(host.sockets).toHaveLength(1);
  connection.close();
});

test("closing while a dial waits on ready aborts the wait and leaves no socket and no timer", async () => {
  const host = fakeHost();
  let waiting: AbortSignal | undefined;
  const connection = open(host.dial, {
    ready: (signal) =>
      new Promise((_resolve, reject) => {
        waiting = signal;
        signal.addEventListener("abort", () => reject(new Error("The connection closed.")));
      }),
  });

  await tick(100);
  connection.close();
  await tick();
  expect(waiting?.aborted).toBe(true);
  expect(host.sockets).toHaveLength(0);
  expect(vi.getTimerCount()).toBe(0);
});

test("a socket's close reason becomes the away state's reason, and a new one replaces it", async () => {
  const reasons = [
    "NSURLErrorDomain -1200: An SSL error has occurred.",
    "NSURLErrorDomain -1004: Could not connect to the server.",
  ];
  const dial = webSocketDial("wss://studio.tail1234.ts.net/api/control", {
    create: () => closingSocket(reasons.shift() ?? ""),
  });
  const connection = open(dial);

  await tick();
  expect(connection.state.get()).toMatchObject({
    kind: "away",
    reason: "NSURLErrorDomain -1200: An SSL error has occurred.",
  });
  await tick(300);
  expect(connection.state.get()).toMatchObject({
    kind: "away",
    reason: "NSURLErrorDomain -1004: Could not connect to the server.",
  });
  connection.close();
});

type Closing = (event: {
  readonly data: unknown;
  readonly code?: number;
  readonly reason?: string;
}) => void;

function closingSocket(reason: string): WebSocketLike {
  const closes: Closing[] = [];
  queueMicrotask(() => {
    for (const listener of closes) listener({ data: undefined, code: 1006, reason });
  });
  return {
    readyState: 0,
    binaryType: "arraybuffer",
    send: () => undefined,
    close: () => undefined,
    addEventListener(type: string, listener: Closing) {
      if (type === "close") closes.push(listener);
    },
  };
}

test("an idle connection asks the server every 10 s, so the server always hears it, and drops one that stopped answering", async () => {
  const host = fakeHost();
  let answering = true;
  host.reply = (socket, request) => {
    if (answering) socket.answer(request.id, request.method === "server.version" ? INFO : {});
  };
  const connection = open(host.dial);

  await tick(100);
  expect(connection.state.get().kind).toBe("open");
  await tick(60_000);
  expect(asked(host.sockets[0], "server.version")).toBe(1 + 6);
  expect(host.sockets).toHaveLength(1);

  answering = false;
  await tick(10_000 + 15_000);
  expect(host.sockets[0]?.readyState).toBe(3);
  connection.close();
});

test("a wake after 45 s with nothing heard, longer than the server keeps a silent connection, redials at once without a probe", async () => {
  const host = fakeHost();
  const connection = open(host.dial);
  await tick(100);
  expect(connection.state.get().kind).toBe("open");

  vi.setSystemTime(Date.now() + 46_000);
  connection.wake();
  await tick();
  expect(asked(host.sockets[0], "server.version")).toBe(1);
  expect(host.sockets.map((socket) => socket.readyState)).toEqual([3, 1]);
  expect(connection.state.get().kind).toBe("open");
  connection.close();
});

test("a stream goes out with the handshake instead of a round trip after it, and a message waits for the server to say who it is", async () => {
  const host = fakeHost();
  let versionAsked: FakeSocket | undefined;
  host.reply = (socket, request) => {
    if (request.method === "server.version") versionAsked = socket;
    else socket.answer(request.id, {});
  };
  const connection = open(host.dial);
  const glances = connection.watch("models.watch", {})[Symbol.asyncIterator]();
  void glances.next();
  void connection
    .call("chats.send", { chat: "chat_1", id: "entry_1", text: "hi" })
    .catch(() => undefined);

  await tick();
  expect(host.sockets[0]?.requests.map((request) => request.method)).toEqual([
    "server.version",
    "models.watch",
  ]);
  versionAsked?.answer(host.sockets[0]?.requests[0]?.id ?? "", INFO);
  await tick();
  expect(host.sockets[0]?.requests.map((request) => request.method)).toContain("chats.send");
  connection.close();
});

test("a resume after minutes away redials at once, and reopens the streams", async () => {
  const host = fakeHost();
  const connection = open(host.dial);
  const turns = connection.watch("turns.watch", { chat: "chat_1" })[Symbol.asyncIterator]();
  void turns.next().catch(() => undefined);
  await tick(100);
  expect(connection.state.get().kind).toBe("open");

  suspend(5 * 60_000);
  connection.resume();
  await tick();

  expect(states(host.sockets)).toEqual([3, 1]);
  expect(host.sockets[1]?.requests.map((request) => request.method).toSorted()).toEqual([
    "server.version",
    "turns.watch",
  ]);
  expect(connection.state.get().kind).toBe("open");
  connection.close();
});

test("a resume after a short time away keeps a socket that answers, and drops a silent one at 2 s", async () => {
  const host = fakeHost();
  const connection = open(host.dial);
  await tick(100);

  suspend(20_000);
  connection.resume();
  await tick(2000);
  expect(states(host.sockets)).toEqual([1]);

  host.reply = (socket, request) => {
    if (socket !== host.sockets[0]) socket.answer(request.id, INFO);
  };
  suspend(20_000);
  connection.resume();
  await tick(1999);
  expect(states(host.sockets)).toEqual([1]);
  await tick(1);
  expect(states(host.sockets)).toEqual([3, 1]);
  expect(connection.state.get().kind).toBe("open");
  connection.close();
});

test("a resume cuts a probe already waiting on a silent server to 2 s", async () => {
  const host = fakeHost();
  const connection = open(host.dial);
  await tick(100);
  expect(connection.state.get().kind).toBe("open");

  host.reply = (socket, request) => {
    if (socket !== host.sockets[0]) socket.answer(request.id, INFO);
  };
  await tick(1500);
  connection.wake();
  await tick();
  expect(asked(host.sockets[0], "server.version")).toBe(2);

  connection.resume();
  await tick(2000);
  expect(states(host.sockets)).toEqual([3, 1]);
  connection.close();
});

test("a resume gives up a dial from before the suspension and dials again at once, however young it is", async () => {
  const host = fakeHost();
  host.opens = false;
  const connection = open(host.dial);
  await tick(1000);
  expect(states(host.sockets)).toEqual([0]);

  host.opens = true;
  connection.resume();
  await tick();
  expect(states(host.sockets)).toEqual([3, 1]);
  expect(connection.state.get().kind).toBe("open");
  connection.close();
});

test("a resume skips the wait before the next retry", async () => {
  const host = fakeHost();
  host.reachable = false;
  const connection = open(host.dial);
  await tick(2000);
  const failed = host.sockets.length;
  expect(connection.retry.get()).toBeGreaterThan(Date.now());

  host.reachable = true;
  connection.resume();
  await tick();
  expect(host.sockets).toHaveLength(failed + 1);
  expect(connection.state.get().kind).toBe("open");
  connection.close();
});

test("drops a resume makes never mark the connection unstable", async () => {
  const host = fakeHost();
  const connection = open(host.dial);
  const seen: ConnectionState[] = [];
  connection.state.subscribe(() => seen.push(connection.state.get()));
  await tick(100);

  for (let away = 0; away < 5; away += 1) {
    suspend(60_000);
    connection.resume();
    await tick();
    expect(connection.state.get().kind).toBe("open");
  }

  expect(host.sockets).toHaveLength(6);
  expect(seen.some((state) => state.kind === "away" && state.unstable)).toBe(false);
  connection.close();
});

test("a wake whose probe hasn't answered in 110 ms dials a replacement in parallel, and whichever answers first wins", async () => {
  const host = fakeHost();
  const held: {
    firstProbe: { socket: FakeSocket; id: string } | undefined;
    replacement: { socket: FakeSocket; id: string } | undefined;
  } = { firstProbe: undefined, replacement: undefined };

  host.reply = (socket, request) => {
    if (request.method !== "server.version") return socket.answer(request.id, {});
    if (socket === host.sockets[0]) {
      if (asked(socket, "server.version") === 1) return socket.answer(request.id, INFO);
      held.firstProbe = { socket, id: request.id };
      return;
    }
    socket.answer(request.id, INFO);
  };

  const connection = open(host.dial);
  await tick(2000);
  expect(connection.state.get().kind).toBe("open");
  expect(host.sockets).toHaveLength(1);

  connection.wake();
  await tick(109);
  expect(host.sockets).toHaveLength(1);

  await tick(1);
  expect(host.sockets).toHaveLength(2);
  expect(host.sockets.map((socket) => socket.readyState)).toEqual([3, 1]);
  expect(connection.state.get().kind).toBe("open");
  connection.close();

  const hostLiveWins = fakeHost();
  const liveHeld: {
    firstProbe: { socket: FakeSocket; id: string } | undefined;
    replacement: { socket: FakeSocket; id: string } | undefined;
  } = { firstProbe: undefined, replacement: undefined };
  hostLiveWins.reply = (socket, request) => {
    if (request.method !== "server.version") return socket.answer(request.id, {});
    if (socket === hostLiveWins.sockets[0]) {
      if (asked(socket, "server.version") === 1) return socket.answer(request.id, INFO);
      liveHeld.firstProbe = { socket, id: request.id };
      return;
    }
    liveHeld.replacement = { socket, id: request.id };
  };

  const connLiveWins = open(hostLiveWins.dial);
  await tick(2000);
  connLiveWins.wake();
  await tick(110);
  expect(hostLiveWins.sockets).toHaveLength(2);
  expect(liveHeld.firstProbe).toBeDefined();
  expect(liveHeld.replacement).toBeDefined();

  const firstProbe = liveHeld.firstProbe;
  if (firstProbe !== undefined) firstProbe.socket.answer(firstProbe.id, INFO);
  await tick();
  expect(hostLiveWins.sockets.map((socket) => socket.readyState)).toEqual([1, 3]);
  expect(connLiveWins.state.get().kind).toBe("open");
  connLiveWins.close();
});

test("repeatable watches pipeline with the handshake on reconnect too, not a round trip after it", async () => {
  const host = fakeHost();
  let holdSecondVersion = false;
  let secondVersionId: string | undefined;
  host.reply = (socket, request) => {
    if (request.method === "models.watch") return;
    if (request.method === "server.version" && socket === host.sockets[1] && holdSecondVersion) {
      secondVersionId = request.id;
      return;
    }
    socket.answer(request.id, request.method === "server.version" ? INFO : {});
  };
  const connection = open(host.dial);
  const stop = new AbortController();

  await tick();
  void connection.watch("models.watch", {}, { signal: stop.signal })[Symbol.asyncIterator]().next();
  await tick(100);
  expect(asked(host.sockets[0], "models.watch")).toBe(1);

  holdSecondVersion = true;
  host.sockets[0]?.close();
  await tick(400);
  expect(host.sockets).toHaveLength(2);
  expect(host.sockets[1]?.requests.map((request) => request.method)).toEqual([
    "server.version",
    "models.watch",
  ]);
  expect(secondVersionId).toBeDefined();

  stop.abort();
  connection.close();
});

test("turns.watch passes after on reconnect from the last snapshot sequence, and advances caller-supplied after", async () => {
  const host = fakeHost();
  const chatA = "chat_resume_plain";
  const chatB = "chat_resume_seeded";
  host.reply = (socket, request) => {
    if (request.method === "server.version") return socket.answer(request.id, INFO);
    if (request.method === "turns.watch" && socket === host.sockets[0]) {
      socket.emit(request.id, { sequence: "42", turns: [] });
    }
  };
  const connection = open(host.dial);
  const stop = new AbortController();

  await tick();
  const iterPlain = connection
    .watch("turns.watch", { chat: chatA, brief: true }, { signal: stop.signal })
    [Symbol.asyncIterator]();
  const iterSeeded = connection
    .watch("turns.watch", { chat: chatB, brief: true, after: "10" }, { signal: stop.signal })
    [Symbol.asyncIterator]();

  expect(await iterPlain.next()).toMatchObject({ done: false, value: { sequence: "42" } });
  expect(await iterSeeded.next()).toMatchObject({ done: false, value: { sequence: "42" } });
  expect(
    host.sockets[0]?.requests
      .filter((request) => request.method === "turns.watch")
      .map((request) => request.params),
  ).toEqual([
    { chat: chatA, brief: true },
    { chat: chatB, brief: true, after: "10" },
  ]);

  const nextPlain = iterPlain.next();
  const nextSeeded = iterSeeded.next();
  host.sockets[0]?.close();
  await tick(400);
  expect(host.sockets).toHaveLength(2);
  expect(
    host.sockets[1]?.requests
      .filter((request) => request.method === "turns.watch")
      .map((request) => request.params),
  ).toEqual([
    { chat: chatA, brief: true, after: "42" },
    { chat: chatB, brief: true, after: "42" },
  ]);

  stop.abort();
  await expect(nextPlain).resolves.toEqual({ done: true, value: undefined });
  await expect(nextSeeded).resolves.toEqual({ done: true, value: undefined });
  connection.close();
});

interface BinaryRequest {
  readonly id: number;
  readonly method: string;
  readonly params: unknown;
}

interface BinarySocket extends ServerSocket {
  readonly requests: BinaryRequest[];
  sendFrame(tag: number, id: number, body: unknown): void;
}

function readVarint(
  bytes: Uint8Array,
  start: number,
): { readonly value: number; readonly next: number } {
  let value = 0;
  let pos = start;
  for (let mult = 1; ; mult *= 128) {
    const byte = bytes[pos++] ?? 0;
    value += (byte & 0x7f) * mult;
    if ((byte & 0x80) === 0) return { value, next: pos };
  }
}

function encodeBinaryFrame(tag: number, id: number, body: unknown): ArrayBuffer {
  const payload = new TextEncoder().encode(JSON.stringify(body));
  const out = new Uint8Array(2 + payload.length);
  out[0] = tag;
  out[1] = id;
  out.set(payload, 2);
  return out.buffer;
}

function binaryHost(reply: (socket: BinarySocket, request: BinaryRequest) => void): {
  readonly sockets: BinarySocket[];
  readonly dial: () => ServerSocket;
} {
  const decoder = new TextDecoder();
  const sockets: BinarySocket[] = [];
  return {
    sockets,
    dial: () => {
      const listeners: Record<"open" | "close" | "message", Listener[]> = {
        open: [],
        close: [],
        message: [],
      };
      const slots = new Map<number, string>();
      let readyState = 0;
      const socket: BinarySocket = {
        requests: [],
        binaryType: "arraybuffer",
        get readyState() {
          return readyState;
        },
        send(data) {
          if (!(data instanceof Uint8Array) || data.length < 2) return;
          const tag = data[0];
          if (tag !== 1 && tag !== 7 && tag !== 8) return;
          const idRead = readVarint(data, 1);
          let pos = idRead.next;
          let method: string;
          if (tag === 7) {
            const slotRead = readVarint(data, pos);
            const lenRead = readVarint(data, slotRead.next);
            pos = lenRead.next + lenRead.value;
            method = decoder.decode(data.subarray(lenRead.next, pos));
            slots.set(slotRead.value, method);
          } else if (tag === 8) {
            const slotRead = readVarint(data, pos);
            pos = slotRead.next;
            method = slots.get(slotRead.value) ?? "";
          } else {
            const lenRead = readVarint(data, pos);
            pos = lenRead.next + lenRead.value;
            method = decoder.decode(data.subarray(lenRead.next, pos));
          }
          const params: unknown =
            pos < data.length ? JSON.parse(decoder.decode(data.subarray(pos))) : {};
          const request: BinaryRequest = { id: idRead.value, method, params };
          socket.requests.push(request);
          queueMicrotask(() => reply(socket, request));
        },
        close() {
          if (readyState === 3) return;
          readyState = 3;
          for (const listener of listeners.close) listener({ data: null });
        },
        addEventListener(type: keyof typeof listeners, listener: Listener) {
          listeners[type].push(listener);
        },
        sendFrame(tag, id, body) {
          if (readyState !== 1) return;
          const data = encodeBinaryFrame(tag, id, body);
          for (const listener of listeners.message) listener({ data });
        },
      };
      sockets.push(socket);
      queueMicrotask(() => {
        readyState = 1;
        for (const listener of listeners.open) listener({ data: null });
      });
      return socket;
    },
  };
}

test("turns.watch clears after on patchFailed so the retry fetches a fresh full snapshot", async () => {
  const chat = "chat_patch_reset";
  let watchAttempt = 0;
  const host = binaryHost((socket, request) => {
    if (request.method === "server.version") return socket.sendFrame(4, request.id, INFO);
    if (request.method !== "turns.watch") return;
    watchAttempt += 1;
    if (watchAttempt === 1) {
      socket.sendFrame(3, request.id, { sequence: "42", turns: [] });
      socket.sendFrame(9, request.id, [7, 1]);
    } else if (watchAttempt === 2) {
      socket.sendFrame(3, request.id, { sequence: "43", turns: [] });
    }
  });

  const connection = open(host.dial);
  const stop = new AbortController();

  await tick();
  const iter = connection
    .watch("turns.watch", { chat, after: "10" }, { signal: stop.signal })
    [Symbol.asyncIterator]();

  const first = await iter.next();
  expect(first).toMatchObject({ done: false, value: { sequence: "42" } });

  const recovered = await iter.next();
  expect(recovered).toMatchObject({ done: false, value: { sequence: "43" } });

  const watches = host.sockets[0]?.requests.filter((request) => request.method === "turns.watch");
  expect(watches?.map((request) => request.params)).toEqual([{ chat, after: "10" }, { chat }]);

  const waiting = iter.next();
  host.sockets[0]?.close();
  await tick(400);
  expect(host.sockets).toHaveLength(2);
  expect(
    host.sockets[1]?.requests.find((request) => request.method === "turns.watch")?.params,
  ).toEqual({
    chat,
    after: "43",
  });

  stop.abort();
  await expect(waiting).resolves.toEqual({ done: true, value: undefined });
  connection.close();
});
