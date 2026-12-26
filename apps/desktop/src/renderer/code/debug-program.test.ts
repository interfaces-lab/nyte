import type { Connection, ConnectionState } from "@nyte-ai/sdk/connect";
import type { DebugSession, DebugStop } from "@nyte-ai/sdk/server";
import { expect, test, vi } from "vitest";
import { listenerSet } from "../lib/listener-set.ts";
import { DebugProgram, knownFrames } from "./debug-program.ts";
import type { DebugProgramState } from "./debug-program.ts";
import { endLook, programLabelNow, programNotes, stopMessage } from "./debug-text.ts";

const SESSION: DebugSession = {
  id: "abc",
  status: "running",
  adapter: "dlv",
  kind: "test",
  target: "shop",
  folder: "/repo",
};

const STOP: DebugStop = {
  number: 1,
  reason: "breakpoint",
  path: "a.go",
  line: 3,
  function: "main.main",
  thread: 1,
  frames: [{ index: 0, function: "main.main", path: "a.go", line: 3 }],
  locals: [],
};

function followed(
  watches: readonly string[] = [],
  answers: Readonly<Record<string, () => unknown>> = {},
) {
  const listeners = listenerSet();
  const calls: { readonly method: string; readonly params: unknown }[] = [];
  const events: DebugSession[] = [];
  let wake: (() => void) | undefined;
  let kind: ConnectionState["kind"] = "open";
  const stub = {
    state: { get: () => ({ kind }), subscribe: listeners.subscribe },
    call: (method: string, params: { readonly expressions?: readonly string[] }) => {
      calls.push({ method, params });
      const answer = answers[method];

      if (answer !== undefined) return Promise.resolve(answer());

      return Promise.resolve({
        values: (params.expressions ?? []).map((expression) => ({ expression, value: "1" })),
        answer: { state: "complete" },
      });
    },
    async *watch() {
      for (;;) {
        const next = events.shift();

        if (next !== undefined) yield next;
        else {
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
        }
      }
    },
  };
  const program = new DebugProgram({
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- a stub of what a program asks of the server
    connection: stub as unknown as Connection,
    session: SESSION,
    watches: () => watches,
    onStop: () => undefined,
  });

  void program.follow();

  return {
    program,
    calls,
    send: async (event: Partial<DebugSession>): Promise<DebugProgramState> => {
      events.push({ ...SESSION, ...event });
      wake?.();
      await vi.waitFor(() => expect(events).toEqual([]));
      await Promise.resolve();

      return program.get();
    },
    turn: (next: ConnectionState["kind"]): void => {
      kind = next;
      listeners.notify();
    },
  };
}

const printed = (from: number, text: string) => ({ from, next: from + text.length, text });

test("what a program prints is there once over a break of the connection, and says what is no longer kept", async () => {
  const { program, send, turn } = followed();
  const read = (): readonly string[] =>
    program.get().lines.map((line) => (line.kind === "value" ? line.value.expression : line.text));

  await send({ printed: printed(0, "one ") });
  await send({
    printed: printed(4, "two\n"),
    logged: [{ path: "a.go", line: 3, text: "i=1" }],
  });
  await send({ printed: printed(8, "three\n") });
  expect(read()).toEqual(["one two\n", "i=1", "three\n"]);

  turn("away");
  expect(program.get().away).toBe(true);
  turn("open");
  await send({
    printed: printed(4, "two\nthree\nfour\n"),
    logged: [{ path: "a.go", line: 3, text: "i=1" }],
  });
  expect(program.get().away).toBe(false);
  expect(read()).toEqual(["4 bytes before this are no longer kept.", "two\nthree\nfour\n", "i=1"]);
  program.leave();
});

test("what a program prints without end is kept up to a limit in all, with one line for what went", async () => {
  const { program, send } = followed();
  const size = 200_000;
  const kept = (): number =>
    program
      .get()
      .lines.reduce((sum, line) => sum + (line.kind === "printed" ? line.text.length : 0), 0);
  const cuts = (): readonly string[] =>
    program.get().lines.flatMap((line) => (line.kind === "cut" ? [line.text] : []));

  await send({ printed: printed(0, "a".repeat(size)) });
  await send({
    printed: printed(size, "b".repeat(size)),
    logged: [{ path: "a.go", line: 3, text: "i=1" }],
  });
  await send({ printed: printed(2 * size, "c".repeat(size)) });
  expect(kept()).toBe(256 * 1024);
  expect(cuts()).toEqual([
    `${String(3 * size - 256 * 1024)} bytes before this are no longer kept.`,
  ]);

  for (const from of [10, 20, 30]) {
    await send({ printed: printed(from * size, "d".repeat(size)) });
  }
  expect(kept()).toBe(size);
  expect(cuts()).toEqual([`${String(30 * size)} bytes before this are no longer kept.`]);
  program.leave();
});

test("what was being read as the connection dropped is read again once it is back", async () => {
  const never = new Promise<never>(() => undefined);
  let lost = true;
  const { program, calls, send, turn } = followed([], {
    "debug.variables": () =>
      lost ? never : { variables: [{ name: "n", value: "1" }], answer: { state: "complete" } },
  });
  const stop: DebugStop = {
    ...STOP,
    locals: [{ name: "items", value: "[]", ref: 7 }],
    frames: [...STOP.frames, { index: 1, function: "main.run", path: "a.go", line: 9 }],
  };
  const reads = (): number => calls.filter(({ method }) => method === "debug.variables").length;

  await send({ status: "stopped", stop });
  program.expand("variables\0items", true);
  expect(program.get().insides.get(7)?.kind).toBe("loading");
  turn("away");
  lost = false;
  turn("open");
  await send({ status: "stopped", stop });
  await vi.waitFor(() => expect(program.get().insides.get(7)?.kind).toBe("listed"));

  lost = true;
  void program.choose({ thread: 1, frame: 1 });
  expect(program.get().variables.kind).toBe("loading");
  turn("away");
  lost = false;
  turn("open");
  const before = reads();

  await send({ status: "stopped", stop });
  await vi.waitFor(() => expect(program.get().variables.kind).toBe("listed"));
  expect(reads()).toBe(before + 1);
  program.leave();
});

test("all of a value that was cut is read for its field, and not one its adapter cut itself", async () => {
  const long = `"${"x".repeat(600)}"`;
  const { program, send } = followed([], {
    "debug.variables": () => ({
      variables: [
        { name: "s", value: long },
        { name: "t", value: '"xx...+88 more"' },
        { name: "u", value: "xx", cut: 9 },
      ],
      answer: { state: "complete" },
    }),
  });

  await send({ status: "stopped", stop: STOP });
  expect(await program.wholeValue({ name: "s", ref: undefined })).toBe(long);
  expect(await program.wholeValue({ name: "t", ref: undefined })).toBeUndefined();
  expect(await program.wholeValue({ name: "u", ref: undefined })).toBeUndefined();
  program.leave();
});

test("a step keeps the stop it left on the panel for a moment, and a long run takes it off", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const { program, send } = followed();

  await send({ status: "stopped", stop: STOP });
  void program.move("next");
  expect((await send({ status: "running" })).stop?.number).toBe(1);
  const stepped = await send({ status: "stopped", stop: { ...STOP, number: 2, line: 4 } });

  expect([stepped.stop?.line, stepped.moving]).toEqual([4, false]);
  void program.move("continue");
  await send({ status: "running" });
  vi.advanceTimersByTime(1000);
  expect([program.get().stop, programLabelNow(program.get(), false)]).toEqual([
    undefined,
    "Running",
  ]);
  program.leave();
  vi.useRealTimers();
});

test("a move names the stop it is about, and watch expressions are asked for as a call takes them", async () => {
  const watches = Array.from({ length: 20 }, (_, index) => `x${String(index)}`);
  const { program, calls, send } = followed(watches);

  await send({ status: "stopped", stop: STOP });
  await vi.waitFor(() => expect(program.get().watched.size).toBe(20));
  expect(calls.map(({ method, params }) => [method, Object.entries(params ?? {}).length])).toEqual([
    ["debug.evaluate", 5],
    ["debug.evaluate", 5],
  ]);
  await program.move("continue", { path: "a.go", line: 9 });
  expect(calls.at(-1)).toEqual({
    method: "debug.continue",
    params: { session: "abc", wait: 0, stop: 1, to: { path: "a.go", line: 9 } },
  });
  expect(programLabelNow({ ...program.get(), stop: undefined }, false)).toBe("Running to a.go:9");
  program.leave();
});

test("the variables that were listed stay through an event that repeats the stop, and are listed again when one was set", async () => {
  const locals = Array.from({ length: 21 }, (_, index) => ({
    name: `v${String(index)}`,
    value: "1",
  }));
  const again = Promise.withResolvers<void>();
  let asked = 0;
  const { program, send } = followed([], {
    "debug.variables": () => {
      asked += 1;
      if (asked === 2) again.resolve();

      return { variables: locals, answer: { state: "complete" } };
    },
  });
  const stopped = (value: string): Partial<DebugSession> => ({
    status: "stopped",
    stop: {
      ...STOP,
      locals: locals.slice(0, 20).map((held) => ({ ...held, value })),
      locals_cut: 1,
    },
  });
  const all = { kind: "listed", variables: locals, cut: 0 };

  await send(stopped("1"));
  await program.readVariables();
  expect(program.get().variables).toEqual(all);
  await send(stopped("1"));
  expect([program.get().variables, asked]).toEqual([all, 1]);
  await send(stopped("2"));
  await again.promise;
  expect(program.get().variables).toEqual(all);
  program.leave();
});

test("the first frames of another thread are not taken for all of them", async () => {
  const frames = Array.from({ length: 12 }, (_, index) => ({
    index,
    function: `f${String(index)}`,
  }));
  const { program, send } = followed([], {
    "debug.threads": () => ({
      threads: [{ id: 2, name: "worker", status: "stopped", frames: frames.slice(0, 8), more: 4 }],
      answer: { state: "complete" },
    }),
    "debug.variables": () => ({ variables: [], answer: { state: "complete" } }),
    "debug.stack": () => ({ frames, answer: { state: "complete" } }),
  });

  await send({ status: "stopped", stop: STOP });
  program.openThreads(true);
  await new Promise<void>((resolve) => {
    program.subscribe(() => {
      if (program.get().threads !== undefined) resolve();
    });
  });
  await program.choose({ thread: 2, frame: 0 });
  const preview = program.get();

  expect([preview.frames, preview.framesMore, knownFrames(preview).length]).toEqual([
    undefined,
    4,
    8,
  ]);
  const said = stopMessage({ state: preview, stop: STOP, target: undefined, changed: [] });

  expect(said).toContain("Stack of thread 2, worker:\n  f0\n");
  await program.readFrames();
  expect([knownFrames(program.get()).length, program.get().framesMore]).toEqual([12, 0]);
  program.leave();
});

test("a wait for the variables ends when the program is left", async () => {
  const { program, send } = followed([], { "debug.variables": () => new Promise(() => {}) });

  await send({ status: "stopped", stop: STOP });
  void program.choose({ thread: 1, frame: 0 });
  const wait = program.listed();

  program.leave();
  await expect(wait).resolves.toBeUndefined();
});

test("every end says how it came, and none that did not stop reads as a success", async () => {
  const { program, send } = followed();
  const base = await send({ status: "stopped", stop: STOP });

  program.leave();
  const ended = (end: DebugSession["end"], stopped: boolean): readonly unknown[] => {
    const state: DebugProgramState = {
      ...base,
      stop: undefined,
      stopped,
      session: { ...SESSION, status: "ended", ...(end === undefined ? {} : { end }) },
    };

    return [programLabelNow(state, false), endLook(state)];
  };

  expect([
    ended({ why: "exited", code: 0 }, true),
    ended({ why: "exited", code: 0 }, false),
    ended({ why: "exited" }, false),
    ended({ why: "stopped" }, true),
    ended({ why: "idle" }, true),
    ended({ why: "run_ended" }, true),
    ended({ why: "server_stopped" }, true),
    ended({ why: "asked" }, true),
    ended({ why: "refused", message: "no" }, false),
    ended({ why: "failed", message: "no" }, false),
  ]).toEqual([
    ["Ended with exit code 0", undefined],
    ["Ended with exit code 0, never stopped", "warning"],
    ["Ended, exit code not known, never stopped", "warning"],
    ["Ended in another window", undefined],
    ["Ended, since nothing followed it", undefined],
    ["Ended with its chat’s run", undefined],
    ["Ended with the Nyte server", undefined],
    ["Ended with the command that started it", undefined],
    ["Didn’t start", "danger"],
    ["The debug adapter failed", "danger"],
  ]);
  expect(
    programNotes({
      state: { ...base, stop: { ...STOP, unwound: true, waiting: 2 } },
      own: true,
      handed: true,
      unsaved: ["a.go"],
      changed: [],
      breakpoints: [],
    }),
  ).toEqual([
    "Its chat’s run has ended. The program is yours now, and ends when this window closes.",
    "The error names this place. Its frames were gone when the program stopped, so there are no variables.",
    "2 more threads stopped after this one. Continue goes to the next.",
    "Runs without the unsaved changes in a.go.",
  ]);
});
