import { expect, test } from "vitest";
import { hostSocket, servePort } from "./host-port.ts";
import type { PortEnd, PortMessage, SocketLike } from "./host-port.ts";

interface ScriptedEnd {
  readonly end: PortEnd;
  readonly posted: PortMessage[];
  deliver(data: unknown): void;
  drop(): void;
  closed(): boolean;
}

function scriptedEnd(): ScriptedEnd {
  const posted: PortMessage[] = [];
  let handlers: Parameters<PortEnd["open"]>[0] | undefined;
  let closed = false;

  return {
    end: {
      open(opened) {
        handlers = opened;
      },
      post: (message) => posted.push(message),
      close() {
        closed = true;
      },
    },
    posted,
    deliver: (data) => handlers?.message(data),
    drop: () => handlers?.closed(),
    closed: () => closed,
  };
}

type SocketListener = (event: {
  readonly data: unknown;
  readonly code: number;
  readonly reason: string;
}) => void;

function fakeSocket() {
  const listeners = new Map<string, SocketListener[]>();
  const sent: string[] = [];
  const closes: string[] = [];

  const socket: SocketLike = {
    binaryType: "arraybuffer",
    send: (data) => sent.push(typeof data === "string" ? data : new TextDecoder().decode(data)),
    close: (code, reason) => closes.push(`${code ?? "none"} ${reason ?? ""}`),
    addEventListener(type: string, listener: SocketListener) {
      listeners.set(type, [...(listeners.get(type) ?? []), listener]);
    },
  };

  return { socket, sent, closes };
}

function mainEnd() {
  const port = scriptedEnd();
  const dialed = fakeSocket();

  servePort(port.end, () => dialed.socket);
  port.deliver({ kind: "socket", id: 1, path: "/v1/socket", protocol: "nyte.control.v1" });

  return { port, dialed };
}

test.each<{
  readonly name: string;
  readonly message: unknown;
  readonly closed: boolean;
  readonly socket: { readonly sent: readonly string[]; readonly closes: readonly string[] };
  readonly posted?: readonly PortMessage[];
}>([
  {
    name: "opened from the window breaks the contract: the port closes and sockets shut 1001",
    message: { kind: "opened", id: 1 },
    closed: true,
    socket: { sent: [], closes: ["1001 The window closed."] },
  },
  {
    name: "a message that matches no kind breaks the contract",
    message: { kind: "frame", id: -1, data: "hi" },
    closed: true,
    socket: { sent: [], closes: ["1001 The window closed."] },
  },
  {
    name: "a message that isn't an object breaks the contract",
    message: "frame",
    closed: true,
    socket: { sent: [], closes: ["1001 The window closed."] },
  },
  {
    name: "a frame reaches the host's socket",
    message: { kind: "frame", id: 1, data: "hi" },
    closed: false,
    socket: { sent: ["hi"], closes: [] },
  },
  {
    name: "a shut closes the host's socket",
    message: { kind: "shut", id: 1, code: 4000, reason: "bye" },
    closed: false,
    socket: { sent: [], closes: ["4000 bye"] },
  },
  {
    name: "a socket on an id in use is refused",
    message: { kind: "socket", id: 1, path: "/v1/socket", protocol: "nyte.control.v1" },
    closed: false,
    socket: { sent: [], closes: [] },
    posted: [{ kind: "shut", id: 1, code: 1011, reason: "The host's socket is not served here." }],
  },
  {
    name: "a message for an id nobody holds is ignored",
    message: { kind: "frame", id: 9, data: "hi" },
    closed: false,
    socket: { sent: [], closes: [] },
  },
])("main's end: $name", (row) => {
  const made = mainEnd();
  made.port.deliver(row.message);

  expect({
    closed: made.port.closed(),
    socket: { sent: made.dialed.sent, closes: made.dialed.closes },
    posted: made.port.posted,
  }).toEqual({ closed: row.closed, socket: row.socket, posted: row.posted ?? [] });
});

test("main's end: the window's port closing shuts sockets 1001", () => {
  const made = mainEnd();
  made.port.drop();

  expect(made.dialed.closes).toEqual(["1001 The window closed."]);
});

test.each<{ readonly code: number; readonly sent: number }>([
  { code: 1000, sent: 1000 },
  { code: 1001, sent: 1000 },
  { code: 1006, sent: 1000 },
  { code: 2999, sent: 1000 },
  { code: 3000, sent: 3000 },
  { code: 4999, sent: 4999 },
  { code: 5000, sent: 1000 },
])("main's end: a window's shut $code closes the host's socket with $sent", (row) => {
  const made = mainEnd();
  made.port.deliver({ kind: "shut", id: 1, code: row.code, reason: "bye" });

  expect(made.dialed.closes).toEqual([`${row.sent} bye`]);
});

async function windowEnd() {
  const port = scriptedEnd();
  const dialed = Promise.withResolvers<void>();

  const open = hostSocket(async () => ({
    ...port.end,
    post: (message) => {
      port.end.post(message);
      dialed.resolve();
    },
  }));

  const socket = open("http://127.0.0.1/v1/socket", "nyte.control.v1");
  const events: string[] = [];
  socket.addEventListener("open", () => events.push("open"));
  socket.addEventListener("message", (event) => events.push(`message ${String(event.data)}`));
  socket.addEventListener("error", () => events.push("error"));
  socket.addEventListener("close", (event) => events.push(`close ${event.code} ${event.reason}`));
  await dialed.promise;
  const id = port.posted.find((message) => message.kind === "socket")?.id ?? -1;

  return { port, events, id };
}

const PORT_CLOSED = "The Nyte host's port closed.";

test.each<{
  readonly name: string;
  readonly message?: (id: number) => unknown;
  readonly drop?: boolean;
  readonly closed: boolean;
  readonly events: readonly string[];
}>([
  {
    name: "a socket from the host breaks the contract: the port closes and sockets shut 1006",
    message: () => ({ kind: "socket", id: 7, path: "/v1/socket", protocol: "nyte.control.v1" }),
    closed: true,
    events: ["error", `close 1006 ${PORT_CLOSED}`],
  },
  {
    name: "a message that matches no kind breaks the contract",
    message: (id) => ({ kind: "shut", id, code: 1.5, reason: "" }),
    closed: true,
    events: ["error", `close 1006 ${PORT_CLOSED}`],
  },
  {
    name: "the host's port closing shuts sockets 1006",
    drop: true,
    closed: false,
    events: ["error", `close 1006 ${PORT_CLOSED}`],
  },
  {
    name: "opened opens the socket",
    message: (id) => ({ kind: "opened", id }),
    closed: false,
    events: ["open"],
  },
  {
    name: "a frame reaches the socket",
    message: (id) => ({ kind: "frame", id, data: "hi" }),
    closed: false,
    events: ["message hi"],
  },
  {
    name: "a shut closes the socket with the host's code",
    message: (id) => ({ kind: "shut", id, code: 4000, reason: "bye" }),
    closed: false,
    events: ["close 4000 bye"],
  },
  {
    name: "a shut 1006 is an error first",
    message: (id) => ({ kind: "shut", id, code: 1006, reason: "lost" }),
    closed: false,
    events: ["error", "close 1006 lost"],
  },
])("the window's end: $name", async (row) => {
  const made = await windowEnd();
  const before = made.port.posted.length;

  if (row.message !== undefined) made.port.deliver(row.message(made.id));

  if (row.drop === true) made.port.drop();

  expect({
    closed: made.port.closed(),
    events: made.events,
    posted: made.port.posted.slice(before),
  }).toEqual({ closed: row.closed, events: row.events, posted: [] });
});
