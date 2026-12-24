import type { Connection } from "@nyte-ai/sdk/connect";
import type { DebugSession, Params } from "@nyte-ai/sdk/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { listenerSet } from "../lib/listener-set.ts";
import { Breakpoints } from "./breakpoints.ts";
import type { KeptDebug } from "./breakpoints.ts";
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

function folders() {
  const listeners = listenerSet();
  let kept: KeptDebug = {};

  return {
    get: () => kept,
    set: (next: KeptDebug) => {
      kept = next;
      listeners.notify();
    },
    subscribe: listeners.subscribe,
  };
}

function opened(save = (): Promise<void> => Promise.resolve()) {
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
        yield session(params.session);
      }
      await new Promise((resolve) => {
        signal.addEventListener("abort", resolve);
      });
    },
  };
  const asked = (method: string): readonly unknown[] =>
    calls.filter((call) => call.method === method).map((call) => call.params);
  const breakpoints = new Breakpoints(FOLDER, folders());
  const debug = new Debugger({
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- a stub of what a debugger asks of the server
    connection: stub as unknown as Connection,
    folder: FOLDER,
    documents: {
      get: () => ({ files: new Map(), marks: new Map(), documents: new Map(), sent: new Set() }),
      subscribe: () => () => undefined,
      save,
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
