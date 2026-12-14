import { describe, expect, it } from "vitest";
import { webSocketDial } from "../src/connect/index.ts";
import type { WebSocketLike } from "../src/connect/index.ts";
import { connect, ServerError } from "../src/server/client.ts";
import type { ServerSocket } from "../src/server/client.ts";

const encode = new TextEncoder();

function mockSocket(): {
  readonly socket: ServerSocket;
  readonly sent: (string | Uint8Array)[];
  readonly deliver: (data: unknown) => void;
} {
  let onMessage: (event: { readonly data: unknown }) => void = () => undefined;
  const sent: (string | Uint8Array)[] = [];
  const socket: ServerSocket = {
    readyState: 1,
    binaryType: "blob",
    send: (data) => void sent.push(data),
    close: () => undefined,
    addEventListener(type: string, listener: (event: { readonly data: unknown }) => void) {
      if (type === "message") onMessage = listener;
    },
  };
  return { socket, sent, deliver: (data) => onMessage({ data }) };
}

function frame(tag: number, id: number, body: unknown): ArrayBuffer {
  const payload = encode.encode(typeof body === "string" ? body : JSON.stringify(body));
  const out = new Uint8Array(2 + payload.length);
  out[0] = tag;
  out[1] = id;
  out.set(payload, 2);
  return out.buffer;
}

const event = (id: number, value: unknown): ArrayBuffer => frame(3, id, value);
const patch = (id: number, value: unknown): ArrayBuffer => frame(9, id, value);
const empty = (id: number): ArrayBuffer => new Uint8Array([6, id]).buffer;

interface Drained {
  readonly events: unknown[];
  readonly result?: unknown;
  readonly error?: unknown;
}

function watch(server: ReturnType<typeof connect>): Promise<Drained> {
  const stream: AsyncIterable<unknown, unknown> = server.watch("files.search", {
    folder: "/repo",
    query: "hi",
  });
  return drain(stream[Symbol.asyncIterator]());
}

async function drain(iterator: AsyncIterator<unknown, unknown>): Promise<Drained> {
  const events: unknown[] = [];
  try {
    for (;;) {
      const next = await iterator.next();
      if (next.done) return { events, result: next.value };
      events.push(next.value);
    }
  } catch (error) {
    return { events, error };
  }
}

async function replay(first: unknown, ...patches: unknown[]): Promise<unknown[]> {
  const { socket, deliver } = mockSocket();
  const watching = watch(connect(socket));
  deliver(event(1, first));
  for (const p of patches) deliver(patch(1, p));
  deliver(empty(1));
  const { events, error } = await watching;
  expect(error).toBeUndefined();
  return events;
}

function expectJSON(actual: unknown, json: string): void {
  const expected: unknown = JSON.parse(json);
  expect(actual).toEqual(expected);
  expect(keyOrder(actual)).toEqual(keyOrder(expected));
}

function keyOrder(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(keyOrder);
  if (typeof value !== "object" || value === null) return value;
  return Object.keys(value).map((key) => [
    key,
    keyOrder(Object.getOwnPropertyDescriptor(value, key)?.value),
  ]);
}

function at(value: unknown, ...path: (string | number)[]): unknown {
  let here = value;
  for (const key of path) here = Object.getOwnPropertyDescriptor(here, key)?.value;
  return here;
}

describe("object patches", () => {
  it("replaces, adds and removes keys, keeping JSON.parse's key order", async () => {
    const events = await replay(
      { a: 1, b: { c: [1, 2] }, d: "x" },
      [1, { a: [0, 2], e: [0, { f: 1 }] }, ["d"]],
      [1, { b: [1, { g: [0, null] }] }],
    );
    expectJSON(events[1], '{"a":2,"b":{"c":[1,2]},"e":{"f":1}}');
    expectJSON(events[2], '{"a":2,"b":{"c":[1,2],"g":null},"e":{"f":1}}');
    expect(at(events[1], "b")).toBe(at(events[0], "b"));
    expect(at(events[2], "e")).toBe(at(events[1], "e"));
    expect(at(events[2], "b", "c")).toBe(at(events[0], "b", "c"));
    expectJSON(events[0], '{"a":1,"b":{"c":[1,2]},"d":"x"}');
  });

  it("orders keys by O when the order changes", async () => {
    const events = await replay(
      { a: 1, b: { x: 1 }, c: 3 },
      [1, { z: [0, 0] }, ["c"], ["z", "b", "a"]],
      [1, {}, [], ["a", "z", "b"]],
      [1, { n: [0, 1] }, [], ["n", "a", "z", "b"]],
    );
    expectJSON(events[1], '{"z":0,"b":{"x":1},"a":1}');
    expectJSON(events[2], '{"a":1,"z":0,"b":{"x":1}}');
    expectJSON(events[3], '{"n":1,"a":1,"z":0,"b":{"x":1}}');
    expect(at(events[3], "b")).toBe(at(events[0], "b"));
  });

  it("puts integer-like keys where JSON.parse does", async () => {
    const events = await replay({ b: 1, "2": 2 }, [1, { "1": [0, 1], a: [0, 0] }]);
    expectJSON(events[1], '{"b":1,"2":2,"1":1,"a":0}');
  });

  it("keeps __proto__ an own key, as JSON.parse does", async () => {
    const events = await replay(
      JSON.parse('{"__proto__":{"x":1},"a":1}'),
      JSON.parse('[1,{"__proto__":[1,{"x":[0,2]}]}]'),
      JSON.parse('[1,{"b":[0,{"__proto__":{"y":1}}]},["__proto__"]]'),
      JSON.parse('[1,{"__proto__":[0,3]},[],["__proto__","a","b"]]'),
    );
    expectJSON(events[1], '{"__proto__":{"x":2},"a":1}');
    expectJSON(events[2], '{"a":1,"b":{"__proto__":{"y":1}}}');
    expectJSON(events[3], '{"__proto__":3,"a":1,"b":{"__proto__":{"y":1}}}');
    for (const e of events) expect(Object.getPrototypeOf(e)).toBe(Object.prototype);
    expect(at(events[1], "__proto__")).toEqual({ x: 2 });
  });
});

describe("array patches", () => {
  it("slides, shrinks and patches elements in place", async () => {
    const events = await replay(
      [1, { id: 2 }, { id: 3, n: [0] }, 4],
      [2, 1, 3, {}, [5, { id: 6 }]],
      [2, 0, 5, { "1": [1, { n: [2, 0, 1, {}, [1]] }] }],
      [2, 1, 2],
    );
    expectJSON(events[1], '[{"id":2},{"id":3,"n":[0]},4,5,{"id":6}]');
    expectJSON(events[2], '[{"id":2},{"id":3,"n":[0,1]},4,5,{"id":6}]');
    expectJSON(events[3], '[{"id":3,"n":[0,1]},4]');
    expect(at(events[1], 0)).toBe(at(events[0], 1));
    expect(at(events[2], 0)).toBe(at(events[0], 1));
    expect(at(events[2], 4)).toBe(at(events[1], 4));
    expect(at(events[3], 0)).toBe(at(events[2], 1));
    expect(events[0]).toEqual([1, { id: 2 }, { id: 3, n: [0] }, 4]);
  });

  it("empties an array and refills it", async () => {
    const events = await replay(
      { list: [1, 2] },
      [1, { list: [2, 0, 0] }],
      [1, { list: [2, 0, 0, {}, ["a"]] }],
    );
    expectJSON(events[1], '{"list":[]}');
    expectJSON(events[2], '{"list":["a"]}');
  });
});

describe("string patches", () => {
  it("cuts and appends in UTF-16 code units", async () => {
    const start = "héllo 👋";
    expect(start.length).toBe(8);
    const events = await replay(
      { text: start },
      [1, { text: [3, 0, 8, " wörld 🌍"] }],
      [1, { text: [3, 6, 11, "!"] }],
      [1, { text: [3, 2, 0, "😀"] }],
    );
    expect(events.map((e) => at(e, "text"))).toEqual([
      "héllo 👋",
      "héllo 👋 wörld 🌍",
      "👋 wörld 🌍!",
      "😀",
    ]);
  });
});

describe("structural sharing", () => {
  it("returns the previous event itself when a patch changes nothing", async () => {
    const events = await replay(
      { a: 1, list: [{ x: 1 }], s: "t" },
      [1, {}],
      [1, { a: [0, 1], list: [2, 0, 1, { "0": [1, {}] }], s: [3, 0, 1, ""] }],
      [1, {}, [], ["a", "list", "s"]],
      [1, { a: [0, 2] }],
    );
    expect(events[1]).toBe(events[0]);
    expect(events[2]).toBe(events[0]);
    expect(events[3]).toBe(events[0]);
    expect(events[4]).not.toBe(events[0]);
    expect(at(events[4], "list")).toBe(at(events[0], "list"));
  });

  it("patches against the last event, whether it came full or patched", async () => {
    const { socket, deliver } = mockSocket();
    const watching = watch(connect(socket));
    deliver(event(1, { a: 1 }));
    deliver(patch(1, [1, { a: [0, 2] }]));
    deliver(event(1, { b: 1 }));
    deliver(patch(1, [1, { c: [0, 3] }]));
    deliver(frame(4, 1, { truncated: true }));
    const done = await watching;
    expect(done.events).toEqual([{ a: 1 }, { a: 2 }, { b: 1 }, { b: 1, c: 3 }]);
    expect(done.result).toEqual({ truncated: true });
  });
});

describe("bad patches", () => {
  it.each([
    ["an unknown kind", [7, 1]],
    ["a patch that isn't an array", { a: 1 }],
    ["a replace with extra parts", [0, 1, 2]],
    ["an object patch on an array", [1, { list: [1, {}] }]],
    ["an added key that isn't a replace", [1, { z: [1, {}] }]],
    ["removing a missing key", [1, {}, ["z"]]],
    ["an order missing a key", [1, {}, [], ["a"]]],
    ["an order with a duplicate key", [1, {}, [], ["a", "a", "s"]]],
    ["an order naming an unknown key", [1, {}, [], ["a", "list", "z"]]],
    ["an array range past the end", [1, { list: [2, 1, 2] }]],
    ["a negative array start", [1, { list: [2, -1, 1] }]],
    ["a fractional array count", [1, { list: [2, 0, 0.5] }]],
    ["an array index outside the range", [1, { list: [2, 0, 1, { "1": [0, 1] }] }]],
    ["a non-decimal array index", [1, { list: [2, 0, 2, { "01": [0, 1] }] }]],
    ["a string range past the end", [1, { s: [3, 1, 4, ""] }]],
    ["a string patch on a number", [1, { a: [3, 0, 0, ""] }]],
    ["a string patch without text", [1, { s: [3, 0, 0] }]],
  ])("fails the call on %s and cancels it", async (_name, bad) => {
    const { socket, sent, deliver } = mockSocket();
    const watching = watch(connect(socket));
    deliver(event(1, { a: 1, list: [1, 2], s: "abc" }));
    deliver(patch(1, bad));
    const { events, error } = await watching;
    expect(events).toEqual([{ a: 1, list: [1, 2], s: "abc" }]);
    expect(error).toBeInstanceOf(ServerError);
    expect(error).toMatchObject({ code: "internal" });
    expect(sent.at(-1)).toEqual(new Uint8Array([2, 1]));
  });

  it("fails a call that gets a patch before any event or bytes that aren't JSON, and leaves others alone", async () => {
    const { socket, sent, deliver } = mockSocket();
    const server = connect(socket);
    const early = watch(server);
    const garbled = watch(server);
    const healthy = watch(server);

    deliver(patch(1, [1, {}]));
    deliver(event(2, { a: 1 }));
    deliver(frame(9, 2, "[1,{"));
    deliver(event(3, { a: 1 }));
    deliver(patch(3, [1, { a: [0, 2] }]));
    deliver(patch(2, [1, {}]));
    deliver(frame(4, 3, { truncated: false }));

    const [first, second, third] = await Promise.all([early, garbled, healthy]);
    expect(first.events).toEqual([]);
    expect(first.error).toMatchObject({ name: "ServerError", code: "internal" });
    expect(second.events).toEqual([{ a: 1 }]);
    expect(second.error).toMatchObject({ name: "ServerError", code: "internal" });
    expect(third).toEqual({ events: [{ a: 1 }, { a: 2 }], result: { truncated: false } });
    const cancels = sent.filter((data) => typeof data !== "string" && data[0] === 2);
    expect(cancels).toEqual([new Uint8Array([2, 1]), new Uint8Array([2, 2])]);
  });

  it("fails a patch after an event that wasn't JSON", async () => {
    const { socket, deliver } = mockSocket();
    const watching = watch(connect(socket));
    deliver(event(1, { a: 1 }));
    deliver(frame(3, 1, "{"));
    deliver(patch(1, [1, { a: [0, 2] }]));
    const { events, error } = await watching;
    expect(events).toEqual([{ a: 1 }]);
    expect(error).toMatchObject({ code: "internal" });
  });
});

it("ignores patches for a call that doesn't watch events", async () => {
  const { socket, sent, deliver } = mockSocket();
  const answer = connect(socket).call("files.search", { folder: "/repo", query: "hi" });
  deliver(patch(1, [1, {}]));
  deliver(frame(4, 1, { truncated: true }));
  await expect(answer).resolves.toEqual({ truncated: true });
  expect(sent.filter((data) => typeof data !== "string" && data[0] === 2)).toEqual([]);
});

describe("webSocketDial", () => {
  function urls(url: string, ...dials: (readonly string[] | undefined)[]): string[] {
    const made: string[] = [];
    const dial = webSocketDial(url, {
      create(address): WebSocketLike {
        made.push(address);
        return {
          readyState: 0,
          binaryType: "blob",
          send: () => undefined,
          close: () => undefined,
          addEventListener: () => undefined,
        };
      },
    });
    for (const serve of dials) dial(serve);
    return made;
  }

  it("asks for patches, after any served services, and never for deflate", () => {
    const made = urls("wss://studio.tailnet.ts.net/api/control", undefined, [], ["canvas", "a b"]);
    expect(made).toEqual([
      "wss://studio.tailnet.ts.net/api/control?patch=1",
      "wss://studio.tailnet.ts.net/api/control?patch=1",
      "wss://studio.tailnet.ts.net/api/control?serve=canvas&serve=a%20b&patch=1",
    ]);
    for (const url of made) expect(url).not.toContain("deflate");
  });

  it("adds to a query the URL already has", () => {
    expect(urls("wss://host/api/control?token=x", undefined, ["canvas"])).toEqual([
      "wss://host/api/control?token=x&patch=1",
      "wss://host/api/control?token=x&serve=canvas&patch=1",
    ]);
  });
});
