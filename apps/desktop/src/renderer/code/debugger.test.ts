import type { Connection } from "@nyte-ai/sdk/connect";
import type { DebugSession, Params } from "@nyte-ai/sdk/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Breakpoints, debugMemory } from "./breakpoints.ts";
import { Debugger } from "./debugger.ts";

const FOLDER = "/repo";

const TARGET = { kind: "test", path: "a_test.go" } as const;

function session(id: string, more: Partial<DebugSession> = {}): DebugSession {
  return {
    id,
    status: "running",
    adapter: "dlv",
    kind: "test",
    target: ".",
    folder: FOLDER,
    ...more,
  };
}

function opened(
  save = (): Promise<void> => Promise.resolve(),
  more: {
    readonly texts?: readonly (readonly [
      string,
      { readonly dirty: boolean; readonly disk: string },
    ])[];
    readonly shut?: readonly string[];
    readonly files?: Readonly<Record<string, string>>;
    readonly event?: Partial<DebugSession>;
    readonly stopFails?: boolean;
  } = {},
) {
  const { texts = [], files = {} } = more;
  const calls: { readonly method: string; readonly params: unknown }[] = [];
  const watching = new Map<string, AbortSignal>();
  const launches = [
    { asked: Promise.withResolvers<void>(), answer: Promise.withResolvers<DebugSession>() },
    { asked: Promise.withResolvers<void>(), answer: Promise.withResolvers<DebugSession>() },
  ] as const;
  const listed = Promise.withResolvers<void>();
  const refusals: PromiseWithResolvers<string>[] = [];
  const answer = { state: "complete" };
  const stub = {
    state: { get: () => ({ kind: "open" }), subscribe: () => () => undefined },
    supports: () => true,
    call: async (method: string, params: unknown) => {
      calls.push({ method, params });
      if (method === "debug.adapters") {
        listed.resolve();

        return { adapters: [{ name: "dlv", files: ["*.go"], state: "ready" }], answer };
      }
      if (method === "files.read") {
        // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the params of files.read
        return { text: files[(params as Params<"files.read">).path] };
      }
      if (method === "debug.stop" && more.stopFails === true) throw new Error("the server is away");
      if (method === "debug.launch") {
        const launch = asked("debug.launch").length === 1 ? launches[0] : launches[1];

        launch.asked.resolve();

        return { session: await launch.answer.promise, answer };
      }
      if (method === "debug.breakpoint" && refusals.length > 0) {
        const reason = await refusals.shift()?.promise;

        return { answer: { state: "unavailable", reason } };
      }

      return { answer };
    },
    async *watch(
      method: string,
      params: Params<"debug.watch">,
      { signal }: { readonly signal: AbortSignal },
    ) {
      if (method === "debug.watch") {
        watching.set(params.session, signal);
        yield session(params.session, more.event);
      }
      await new Promise((resolve) => {
        signal.addEventListener("abort", resolve);
      });
    },
  };
  const asked = (method: string): readonly unknown[] =>
    calls.filter((call) => call.method === method).map((call) => call.params);
  const breakpoints = new Breakpoints(FOLDER);
  const debug = new Debugger({
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- a stub of what a debugger asks of the server
    connection: stub as unknown as Connection,
    folder: FOLDER,
    documents: {
      get: () => ({ documents: new Map(texts) }),
      subscribe: () => () => undefined,
      save,
      look: () => Promise.resolve(more.shut ?? []),
    },
    breakpoints,
  });
  const close = debug.start(() => undefined);

  return {
    debug,
    breakpoints,
    close,
    watching,
    refusals,
    asked,
    listed: listed.promise,
    launching: async (count: 0 | 1) => {
      await launches[count].asked.promise;

      return launches[count].answer;
    },
  };
}

beforeEach(() => {
  debugMemory.set({});
  vi.stubGlobal("window", new EventTarget());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

test("going back to this window's program lets go of the chat's that was open", async () => {
  const { debug, close, launching, watching } = opened();
  const launch = debug.launch(TARGET);

  (await launching(0)).resolve(session("own"));
  await launch;
  debug.open(session("theirs", { chat: "chat_1" }));
  expect(watching.get("theirs")?.aborted).toBe(false);
  debug.open(session("own"));
  expect([watching.get("theirs")?.aborted, watching.get("own")?.aborted]).toEqual([true, false]);
  close();
});

test("a window that closes while a program is launched ends it once it is there, and launches none after", async () => {
  const late = opened();
  const launch = late.debug.launch(TARGET);
  const answer = await late.launching(0);

  late.close();
  answer.resolve(session("late"));
  await launch;
  expect([late.asked("debug.stop"), [...late.watching.keys()]]).toEqual([
    [{ session: "late" }],
    [],
  ]);

  const saving = Promise.withResolvers<void>();
  const early = opened(() => saving.promise);
  const never = early.debug.launch(TARGET);

  await early.listed;
  early.close();
  saving.resolve();
  await never;
  expect(early.asked("debug.launch")).toEqual([]);
});

test("breakpoints changed while a program is launched are changed in it once it is there", async () => {
  const { debug, breakpoints, close, launching, asked } = opened();

  breakpoints.set({ path: "a.go", line: 3 });
  const launch = debug.launch(TARGET);
  const answer = await launching(0);

  breakpoints.remove(new Set(breakpoints.get().breakpoints.map((held) => held.id)));
  breakpoints.set({ path: "a.go", line: 5 });
  answer.resolve(session("own"));
  await launch;
  expect(asked("debug.breakpoint")).toEqual([
    { session: "own", path: "a.go", line: 5 },
    { session: "own", path: "a.go", line: 3, remove: true },
  ]);
  close();
});

test("what a program that was replaced refused is not said of the one that is there", async () => {
  const { debug, breakpoints, close, launching, refusals } = opened();
  const first = debug.launch(TARGET);

  (await launching(0)).resolve(session("first"));
  await first;
  const refusal = Promise.withResolvers<string>();

  refusals.push(refusal);
  breakpoints.set({ path: "a.go", line: 5 });
  const second = debug.launch(TARGET);

  (await launching(1)).resolve(session("second"));
  await second;
  refusals.push(Promise.withResolvers<string>());
  refusals[0]?.resolve("no code here either");
  refusal.resolve("no code there");
  breakpoints.set({ path: "a.go", line: 7 });
  const states = (): readonly string[] =>
    [...debug.get().statuses.values()].map((status) => status.state);

  await new Promise<void>((resolve) => {
    debug.subscribe(() => {
      if (states().includes("unbound")) resolve();
    });
  });
  expect(states()).toEqual(["set", "unbound"]);
  close();
});

test("a chat's program that is handed over gets this window's breakpoints, and the chat's stay listed until they are cleared", async () => {
  const theirs = { path: "a.go", line: 31, bound: true };
  const { debug, breakpoints, close, listed, asked } = opened(undefined, {
    event: { breakpoints: [theirs] },
  });

  await listed;
  breakpoints.set({ path: "a.go", line: 32 });
  debug.open(session("theirs", { chat: "chat_1" }));
  await vi.waitFor(() => expect(debug.get().shown?.handed).toBe(true));
  expect(asked("debug.breakpoint")).toEqual([{ session: "theirs", path: "a.go", line: 32 }]);
  expect([...debug.get().statuses.values()].map(({ state }) => state)).toEqual(["set"]);
  expect(debug.get().others).toEqual([theirs]);
  await debug.clear(theirs);
  expect(asked("debug.breakpoint").at(-1)).toEqual({
    session: "theirs",
    path: "a.go",
    line: 31,
    remove: true,
  });
  close();
});

test("a breakpoint in a file that changed while it was closed is sent at the line its text is on now", async () => {
  const { debug, breakpoints, close, launching, asked } = opened(undefined, {
    files: { "cov.go": 'package cov\n\n\n\nreturn "pos"\n' },
  });

  breakpoints.set({ path: "cov.go", line: 2, text: 'return "pos"' });
  const launch = debug.launch(TARGET);

  (await launching(0)).resolve(session("own"));
  await launch;
  expect(asked("debug.launch")).toMatchObject([{ breakpoints: [{ path: "cov.go", line: 5 }] }]);
  close();
});

test("a Go file whose package is no program is not launched, and says so", async () => {
  const { debug, close, asked } = opened(undefined, {
    files: { "price.go": "// package main is elsewhere\npackage shop\n" },
  });

  await debug.launch({ kind: "program", path: "price.go" });
  expect(asked("debug.launch")).toEqual([]);
  expect(debug.get().launching?.why).toBe(
    "price.go is in package shop, which is no program. Debug one of its tests, or a file in package main.",
  );
  close();
});

test("a file that was unsaved before the program started is not said to have changed since", async () => {
  const { debug, close, launching } = opened(undefined, {
    texts: [["b.go", { dirty: true, disk: "1" }]],
    shut: ["c.go"],
  });
  const launch = debug.launch(TARGET);

  (await launching(0)).resolve(session("own"));
  await launch;
  expect(debug.get().shown?.unsaved).toEqual(["b.go", "c.go"]);
  expect(debug.get().changed).toEqual([]);
  close();
});

test("a program that could not be ended is not shown as ending", async () => {
  const { debug, close, launching } = opened(undefined, { stopFails: true });
  const launch = debug.launch(TARGET);

  (await launching(0)).resolve(session("own"));
  await launch;
  const end = debug.end();

  expect(debug.get().shown?.ending).toBe(true);
  await end;
  expect(debug.get().shown?.ending).toBe(false);
  expect(debug.get().now?.refused).toBe("the server is away");
  close();
});

test("a program that was opened during a launch is let go of once the new one is there", async () => {
  const { debug, close, launching, watching, asked } = opened(undefined, {
    event: { chat: "chat_1" },
  });
  const launch = debug.launch(TARGET);
  const answer = await launching(0);

  debug.open(session("theirs", { chat: "chat_1" }));
  answer.resolve(session("own"));
  await launch;
  expect([watching.get("theirs")?.aborted, watching.get("own")?.aborted]).toEqual([true, false]);
  expect(asked("debug.stop")).toEqual([]);
  close();
});
