import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { open } from "../src/connect/index.ts";
import type { ConnectionState } from "../src/connect/index.ts";
import type { ServerSocket } from "../src/server/client.ts";

type Listener = (event: { readonly data: unknown }) => void;

interface Request {
  readonly id: string;
  readonly method: string;
}

interface FakeSocket extends ServerSocket {
  readonly requests: Request[];
}

interface FakeHost {
  readonly sockets: FakeSocket[];
  reachable: boolean;
  opens: boolean;
  answers: (index: number) => boolean;
  readonly dial: () => ServerSocket;
}

const INFO = { version: "fake", build: "fake", id: "server_fake", name: "fake" };

function fakeHost(): FakeHost {
  const host: FakeHost = {
    sockets: [],
    reachable: true,
    opens: true,
    answers: () => true,
    dial: () => {
      const listeners: Record<"open" | "close" | "message", Listener[]> = {
        open: [],
        close: [],
        message: [],
      };
      const index = host.sockets.length;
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
          const request = { id: String(frame.id), method: String(frame.method) };
          socket.requests.push(request);
          queueMicrotask(() => {
            if (readyState !== 1 || !host.answers(index) || request.method.endsWith(".watch")) {
              return;
            }
            const result = request.method === "server.version" ? INFO : {};
            const reply = JSON.stringify({ type: "response", id: request.id, result });
            for (const listener of listeners.message) listener({ data: reply });
          });
        },
        close() {
          if (readyState === 3) return;
          readyState = 3;
          for (const listener of listeners.close) listener({ data: null });
        },
        addEventListener(type: keyof typeof listeners, listener: Listener) {
          listeners[type].push(listener);
        },
      };
      host.sockets.push(socket);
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
const states = (socket: FakeSocket[]): number[] => socket.map((one) => one.readyState);

const suspend = (ms: number): void => {
  vi.setSystemTime(Date.now() + ms);
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
});

afterEach(() => {
  vi.useRealTimers();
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

  host.answers = (index) => index !== 0;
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

  host.answers = (index) => index !== 0;
  await tick(1500);
  connection.wake();
  await tick();
  expect(host.sockets[0]?.requests.filter((r) => r.method === "server.version")).toHaveLength(2);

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
