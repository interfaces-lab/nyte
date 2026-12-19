import { expect, it } from "vitest";
import { connect, errorCodes, first, ServerError } from "../src/server/client.ts";
import type { ServerSocket } from "../src/server/client.ts";

const encode = new TextEncoder();

function mockSocket(binary = false): {
  readonly socket: ServerSocket;
  readonly deliver: (data: unknown) => void;
  readonly close: () => void;
} {
  let onMessage: (event: { readonly data: unknown }) => void = () => undefined;
  let onClose: () => void = () => undefined;
  const socket: ServerSocket = {
    readyState: 1,
    ...(binary ? { binaryType: "blob" } : {}),
    send: () => undefined,
    close: () => undefined,
    addEventListener(type: string, listener: (event: { readonly data: unknown }) => void) {
      if (type === "message") onMessage = listener;
      if (type === "close") onClose = () => listener({ data: undefined });
    },
  };
  return {
    socket,
    deliver: (data) => onMessage({ data }),
    close: () => onClose(),
  };
}

function binaryFrame(tag: number, id: number, payload?: Uint8Array): ArrayBuffer {
  const body = payload ?? new Uint8Array(0);
  const out = new Uint8Array(2 + body.length);
  out[0] = tag;
  out[1] = id;
  out.set(body, 2);
  return out.buffer;
}

function binaryJSON(tag: number, id: number, value: object): ArrayBuffer {
  return binaryFrame(tag, id, encode.encode(JSON.stringify(value)));
}

async function collect<T, R>(stream: AsyncIterable<T, R>): Promise<{ events: T[]; result: R }> {
  const events: T[] = [];
  const iterator = stream[Symbol.asyncIterator]();
  for (;;) {
    const next = await iterator.next();
    if (next.done) return { events, result: next.value };
    events.push(next.value);
  }
}

it("yields the events that arrive with the response while the consumer is busy with an earlier one", async () => {
  const { socket, deliver } = mockSocket();
  const frame = (body: object): void => deliver(JSON.stringify({ id: "1", ...body }));
  const seen: unknown[] = [];

  const watching = (async () => {
    const search = connect(socket).watch("files.search", { folder: "/repo", query: "hi" });
    for await (const event of search) {
      seen.push(event.path);

      if (event.path === "first.ts") {
        frame({ type: "event", event: { path: "last.ts", matches: [] } });
        frame({ type: "response", result: {} });
        await Promise.resolve();
      }
    }
  })();

  await Promise.resolve();
  frame({ type: "event", event: { path: "first.ts", matches: [] } });
  await watching;

  expect(seen).toEqual(["first.ts", "last.ts"]);
});

it("reads a watch once: its first event, or an error when it answers without one", async () => {
  const { socket, deliver } = mockSocket();
  const server = connect(socket);

  const read = first(server, "files.search", { folder: "/repo", query: "hi" });
  await Promise.resolve();
  deliver(JSON.stringify({ id: "1", type: "event", event: { path: "a.ts", matches: [] } }));
  await expect(read).resolves.toEqual({ path: "a.ts", matches: [] });

  const empty = first(server, "files.search", { folder: "/repo", query: "none" });
  await Promise.resolve();
  deliver(JSON.stringify({ id: "2", type: "response", result: {} }));
  await expect(empty).rejects.toThrow("files.search ended before its first event");
});

it("returns the final streaming result from a JSON response frame", async () => {
  const { socket, deliver } = mockSocket();
  const server = connect(socket);
  const search = collect(server.watch("files.search", { folder: "/repo", query: "hi", limit: 1 }));

  await Promise.resolve();
  deliver(JSON.stringify({ id: "1", type: "event", event: { path: "a.ts", matches: [] } }));
  deliver(JSON.stringify({ id: "1", type: "response", result: { truncated: true } }));

  await expect(search).resolves.toEqual({
    events: [{ path: "a.ts", matches: [] }],
    result: { truncated: true },
  });
});

it("reads an error that isn't an object as no error, and a message that isn't a string as empty, as clients before typed frames did", async () => {
  const { socket, deliver } = mockSocket();
  const server = connect(socket);
  const answers = [1, 2, 3, 4].map(async (id) => {
    const asked = server.call("server.version", {});
    await Promise.resolve();
    const error = [null, false, "oops", { code: "not_found", message: 123 }][id - 1];
    deliver(JSON.stringify({ type: "response", id: String(id), result: { ok: true }, error }));
    return asked.then(
      (result) => ({ result }),
      (failed: unknown) =>
        failed instanceof ServerError ? { code: failed.code, message: failed.message } : failed,
    );
  });

  await expect(Promise.all(answers)).resolves.toEqual([
    { result: { ok: true } },
    { result: { ok: true } },
    { result: { ok: true } },
    { code: "not_found", message: "" },
  ]);
});

it("returns the final streaming result from binary response and empty-response frames", async () => {
  const { socket, deliver } = mockSocket(true);
  const server = connect(socket);

  const truncated = collect(
    server.watch("files.search", { folder: "/repo", query: "hi", limit: 1 }),
  );
  const complete = collect(
    server.watch("files.search", { folder: "/repo", query: "hi", limit: 10 }),
  );

  await Promise.resolve();
  deliver(binaryJSON(3, 1, { path: "a.ts", matches: [] }));
  deliver(binaryJSON(4, 1, { truncated: true }));
  deliver(binaryFrame(6, 2));

  await expect(truncated).resolves.toEqual({
    events: [{ path: "a.ts", matches: [] }],
    result: { truncated: true },
  });
  await expect(complete).resolves.toEqual({
    events: [],
    result: {},
  });
});

it("returns undefined when a watch stream is aborted via AbortSignal", async () => {
  const { socket, deliver } = mockSocket();
  const server = connect(socket);

  const already = new AbortController();
  already.abort();
  await expect(
    collect(
      server.watch("files.search", { folder: "/repo", query: "hi" }, { signal: already.signal }),
    ),
  ).resolves.toEqual({ events: [], result: undefined });

  const stop = new AbortController();
  const iter = server
    .watch("files.search", { folder: "/repo", query: "hi" }, { signal: stop.signal })
    [Symbol.asyncIterator]();

  const first = iter.next();
  await Promise.resolve();
  deliver(JSON.stringify({ id: "1", type: "event", event: { path: "a.ts", matches: [] } }));
  await expect(first).resolves.toEqual({ done: false, value: { path: "a.ts", matches: [] } });

  const ending = iter.next();
  stop.abort();
  await expect(ending).resolves.toEqual({ done: true, value: undefined });
});

it("yields earlier events before throwing ServerError when a stream fails", async () => {
  const text = mockSocket();
  const textIter = connect(text.socket)
    .watch("files.search", { folder: "/missing", query: "hi" })
    [Symbol.asyncIterator]();

  const textFirst = textIter.next();
  await Promise.resolve();
  text.deliver(JSON.stringify({ id: "1", type: "event", event: { path: "a.ts", matches: [] } }));
  text.deliver(
    JSON.stringify({
      id: "1",
      type: "response",
      error: { code: "not_found", message: "folder missing" },
    }),
  );

  await expect(textFirst).resolves.toEqual({ done: false, value: { path: "a.ts", matches: [] } });
  await expect(textIter.next()).rejects.toSatisfy(
    (cause) =>
      cause instanceof ServerError &&
      cause.code === "not_found" &&
      cause.message === "folder missing",
  );

  const bin = mockSocket(true);
  const binIter = connect(bin.socket)
    .watch("files.search", { folder: "/missing", query: "hi" })
    [Symbol.asyncIterator]();

  const binFirst = binIter.next();
  await Promise.resolve();
  bin.deliver(binaryJSON(3, 1, { path: "b.ts", matches: [] }));
  const codeByte = errorCodes.indexOf("denied") + 1;
  const msg = encode.encode("no access");
  const errPayload = new Uint8Array(1 + msg.length);
  errPayload[0] = codeByte;
  errPayload.set(msg, 1);
  bin.deliver(binaryFrame(5, 1, errPayload));

  await expect(binFirst).resolves.toEqual({ done: false, value: { path: "b.ts", matches: [] } });
  await expect(binIter.next()).rejects.toSatisfy(
    (cause) =>
      cause instanceof ServerError && cause.code === "denied" && cause.message === "no access",
  );
});

function unavailable(cause: unknown): boolean {
  return cause instanceof ServerError && cause.code === "unavailable";
}

it("closing fails every call at once, without waiting for the socket to report that it closed", async () => {
  const { socket } = mockSocket();
  const server = connect(socket);
  const running = server.call("server.version", {});

  server.close();

  await expect(running).rejects.toSatisfy(unavailable);
  await expect(server.call("server.version", {})).rejects.toSatisfy(unavailable);
});

function socketThat(send: (readyState: number) => void): {
  readonly socket: ServerSocket;
  readonly sent: unknown[];
  readonly closing: () => void;
} {
  let readyState = 1;
  const sent: unknown[] = [];
  const socket: ServerSocket = {
    get readyState() {
      return readyState;
    },
    send(data) {
      send(readyState);
      sent.push(data);
    },
    close: () => undefined,
    addEventListener: () => undefined,
  };
  return { socket, sent, closing: () => (readyState = 2) };
}

async function unhandledRejections(run: () => Promise<void>): Promise<unknown[]> {
  const seen: unknown[] = [];
  const record = (reason: unknown): void => void seen.push(reason);
  process.on("unhandledRejection", record);
  try {
    await run();
    await new Promise((resolve) => setTimeout(resolve, 0));
  } finally {
    process.off("unhandledRejection", record);
  }
  return seen;
}

function outcome(promise: Promise<unknown>): Promise<unknown> {
  return Promise.race([
    promise.then(
      () => "resolved",
      (cause: unknown) => cause,
    ),
    new Promise((resolve) => setTimeout(() => resolve("still pending"), 0)),
  ]);
}

it("a call made while an opened socket is closing fails as unavailable and sends nothing", async () => {
  const { socket, sent, closing } = socketThat((readyState) => {
    if (readyState !== 1) throw new Error("INVALID_STATE_ERR");
  });
  const server = connect(socket);
  closing();

  const unhandled = await unhandledRejections(async () => {
    await expect(outcome(server.call("server.version", {}))).resolves.toSatisfy(unavailable);
  });

  expect(unhandled).toEqual([]);
  expect(sent).toEqual([]);
  await expect(outcome(server.closed)).resolves.toBe("resolved");
});

it("a send that throws fails the call as unavailable and shuts the client", async () => {
  const { socket } = socketThat(() => {
    throw new Error("socket gone");
  });
  const server = connect(socket);

  const unhandled = await unhandledRejections(async () => {
    await expect(outcome(server.call("server.version", {}))).resolves.toSatisfy(unavailable);
  });

  expect(unhandled).toEqual([]);
  await expect(outcome(server.closed)).resolves.toBe("resolved");
});

it("an event still queued when the socket drops is not delivered after the drop", async () => {
  const { socket, deliver, close } = mockSocket();
  const iter = connect(socket).watch("models.watch", {})[Symbol.asyncIterator]();
  const first = iter.next();
  await Promise.resolve();
  deliver(JSON.stringify({ id: "1", type: "event", event: { stale: false } }));
  await expect(first).resolves.toEqual({ done: false, value: { stale: false } });

  deliver(JSON.stringify({ id: "1", type: "event", event: { stale: true } }));
  close();

  await expect(iter.next()).rejects.toSatisfy(unavailable);
});

it.each([
  { kind: "an error frame without its code", frame: [5, 1] },
  { kind: "a frame of a kind it doesn't know", frame: [10, 1, 0] },
])("fails the call it was sent for when the server sends $kind", async ({ frame }) => {
  const { socket, deliver } = mockSocket(true);
  const asked = connect(socket).call("server.version", {});

  deliver(new Uint8Array(frame).buffer);

  await expect(asked).rejects.toSatisfy(
    (cause) => cause instanceof ServerError && cause.code === "internal",
  );
});

it("resolves server.closed on close(), socket close, and an already-closed socket", async () => {
  const { socket, close } = mockSocket();

  const byEvent = connect(socket);
  let resolved = false;
  void byEvent.closed.then(() => {
    resolved = true;
  });
  await Promise.resolve();
  expect(resolved).toBe(false);

  close();
  await byEvent.closed;
  expect(resolved).toBe(true);

  const alreadyClosed = connect({
    readyState: 3,
    send: () => undefined,
    close: () => undefined,
    addEventListener: () => undefined,
  });
  await alreadyClosed.closed;
});

function ackingSocket(): {
  readonly socket: ServerSocket;
  readonly sent: (string | Uint8Array)[];
  readonly deliver: (data: unknown) => void;
  readonly acks: () => Uint8Array[];
} {
  const sent: (string | Uint8Array)[] = [];
  let onMessage: (event: { readonly data: unknown }) => void = () => undefined;
  const socket: ServerSocket = {
    readyState: 1,
    binaryType: "blob",
    send: (data) => void sent.push(data),
    close: () => undefined,
    addEventListener(type: string, listener: (event: { readonly data: unknown }) => void) {
      if (type === "message") onMessage = listener;
    },
  };
  return {
    socket,
    sent,
    deliver: (data) => onMessage({ data }),
    acks: () => sent.filter((f): f is Uint8Array => f instanceof Uint8Array && f[0] === 12),
  };
}

it("asks with TagAcks (13) before anything else whether the server reads TagAck", () => {
  const { socket, sent } = ackingSocket();
  connect(socket);

  expect(sent).toEqual([new Uint8Array([13, 0])]);
});

it("sends TagAck (12) as a watch consumes binary event and patch frames once the server answered TagAcks, and not after the stream ends", async () => {
  const { socket, deliver, acks } = ackingSocket();
  const server = connect(socket);
  deliver(binaryFrame(13, 0));
  const iter = server.watch("models.watch", {})[Symbol.asyncIterator]();
  const first = iter.next();
  await Promise.resolve();

  deliver(binaryJSON(3, 1, { count: 1 }));
  deliver(binaryJSON(9, 1, [1, { count: [0, 2] }]));
  await expect(first).resolves.toEqual({ done: false, value: { count: 1 } });
  expect(acks()).toEqual([new Uint8Array([12, 1])]);

  await expect(iter.next()).resolves.toEqual({ done: false, value: { count: 2 } });
  expect(acks()).toEqual([new Uint8Array([12, 1]), new Uint8Array([12, 1])]);

  deliver(binaryJSON(3, 1, { count: 3 }));
  deliver(binaryFrame(6, 1));
  await expect(iter.next()).resolves.toEqual({ done: false, value: { count: 3 } });
  await expect(iter.next()).resolves.toEqual({ done: true, value: {} });
  expect(acks()).toHaveLength(2);
});

it("never sends TagAck to a server that answers TagAcks with an error, as one from before December 18, 2026 does", async () => {
  const { socket, deliver, acks } = ackingSocket();
  const server = connect(socket);
  const iter = server.watch("models.watch", {})[Symbol.asyncIterator]();
  const first = iter.next();
  await Promise.resolve();

  deliver(binaryJSON(3, 1, { count: 1 }));
  deliver(binaryFrame(5, 0, encode.encode("\u0001unknown binary frame tag")));
  await expect(first).resolves.toEqual({ done: false, value: { count: 1 } });
  deliver(binaryJSON(3, 1, { count: 2 }));
  await expect(iter.next()).resolves.toEqual({ done: false, value: { count: 2 } });

  expect(acks()).toEqual([]);
});

it("sends neither TagAcks nor TagAck on a text socket", async () => {
  const sent: (string | Uint8Array)[] = [];
  let onMessage: (event: { readonly data: unknown }) => void = () => undefined;
  const socket: ServerSocket = {
    readyState: 1,
    send: (data) => void sent.push(data),
    close: () => undefined,
    addEventListener(type: string, listener: (event: { readonly data: unknown }) => void) {
      if (type === "message") onMessage = listener;
    },
  };
  const iter = connect(socket).watch("models.watch", {})[Symbol.asyncIterator]();
  const first = iter.next();
  await Promise.resolve();
  onMessage({ data: JSON.stringify({ id: "1", type: "event", event: { count: 1 } }) });
  await first;

  expect(sent.every((frame) => typeof frame === "string")).toBe(true);
});

it("names the method in every binary request, as TagRequest (1)", async () => {
  const sent: (string | Uint8Array)[] = [];
  const socket: ServerSocket = {
    readyState: 1,
    binaryType: "blob",
    send: (data) => void sent.push(data),
    close: () => undefined,
    addEventListener: () => undefined,
  };
  const server = connect(socket);

  void server.call("server.version", {}).catch(() => undefined);
  void server.call("server.version", {}).catch(() => undefined);
  void server.call("chats.read", { chat: "chat_1" }).catch(() => undefined);
  await Promise.resolve();

  const method = (name: string): number[] => [name.length, ...encode.encode(name)];
  expect(sent).toEqual([
    new Uint8Array([13, 0]),
    new Uint8Array([1, 1, ...method("server.version")]),
    new Uint8Array([1, 2, ...method("server.version")]),
    new Uint8Array([1, 3, ...method("chats.read"), ...encode.encode('{"chat":"chat_1"}')]),
  ]);
});
