// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "../../src/connect/index.ts";
import type { ChatsChange, ChatsStep, ChatsTurn, IdEntry } from "../../src/server/client.ts";
import type { Document } from "happy-dom";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, test } from "vitest";
import { useTurnsFeed } from "../../src/react/use-feed.ts";
import { useTranscriptTurns, useTurnSteps } from "../../src/react/use-transcript-feed.ts";
import type { TranscriptTurns, TurnSteps } from "../../src/react/use-transcript-feed.ts";
import type { WorkReadOptions } from "../../src/react/use-feed.ts";

declare const document: Document;
declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const PAGE = 2;
const AT = "2026-12-11T16:58:00.000Z";

function step(key: string, text = key): ChatsStep {
  return { key, entry: key, created_at: AT, kind: "text", text };
}

function steps(count: number): ChatsStep[] {
  return Array.from({ length: count }, (_, index) => step(`s${String(index + 1)}`));
}

function numberedKeys(count: number): string[] {
  return steps(count).map((one) => one.key);
}

function Shown<T>({ seen, frame }: { readonly seen: T[]; readonly frame: T }) {
  seen.push(frame);

  return null;
}

interface Sent {
  readonly method: string;
  readonly params: Record<string, unknown>;
}

function serving(held: Record<IdEntry, ChatsStep[]>) {
  const sent: Sent[] = [];
  const failing = new Set<string>();

  const page = (turn: IdEntry, before: string | undefined, brief: boolean) => {
    const all = held[turn] ?? [];
    const end = before === undefined ? all.length : all.findIndex((one) => one.key === before);
    const start = Math.max(0, end - PAGE);
    const shown = all.slice(start, end);

    return {
      steps: brief ? shown.map((one) => ({ ...one, text: "brief" })) : shown,
      earlier: start > 0 ? all[start]?.key : undefined,
    };
  };

  const turn = (id: IdEntry, brief = false): ChatsTurn => {
    const latest = page(id, undefined, brief);

    return {
      id,
      run: "run_1",
      created_at: AT,
      sequence: "1",
      work: {},
      steps: latest.steps,
      ...(latest.earlier === undefined ? {} : { earlier_steps: latest.earlier }),
    };
  };

  const answer = (method: string, params: Record<string, unknown>) => {
    const brief = params["brief"] === true;

    if (method === "turns.list") return { turns: [turn("turn_0", brief)], runs: [] };
    const listed = page(String(params["turn"]), String(params["before"]), brief);

    return {
      steps: listed.steps,
      ...(listed.earlier === undefined ? {} : { earlier: listed.earlier }),
    };
  };

  const stub = {
    state: { get: () => ({ kind: "open" as const }), subscribe: () => () => undefined },
    call: (method: string, params: Record<string, unknown>) => {
      sent.push({ method, params });
      const before = params["before"];

      return typeof before === "string" && failing.delete(before)
        ? Promise.reject(new Error("socket closed"))
        : Promise.resolve(answer(method, params));
    },
    watch: (method: string, params: Record<string, unknown>, call: { signal: AbortSignal }) => {
      sent.push({ method, params });

      return {
        [Symbol.asyncIterator]: () => ({
          next: () =>
            new Promise<IteratorResult<never>>((resolve) => {
              call.signal.addEventListener("abort", () =>
                resolve({ value: undefined, done: true }),
              );
            }),
        }),
      };
    },
    close: () => undefined,
  };

  return {
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal stub for the methods the hooks call.
    connection: stub as unknown as Connection,
    sent,
    failing,
    turn,
    befores: () => sent.map(({ method, params }) => `${method} ${String(params["before"])}`),
  };
}

async function following(
  connection: Connection,
  initial: readonly ChatsTurn[],
  options?: WorkReadOptions,
) {
  const seen: TurnSteps[] = [];

  function Consumer({ turns }: { readonly turns: readonly ChatsTurn[] }) {
    return createElement(Shown<TurnSteps>, {
      seen,
      frame: useTurnSteps(connection, "chat_1", turns, options),
    });
  }

  const root = createRoot(document.createElement("div"));
  const show = (turns: readonly ChatsTurn[]) =>
    act(async () => root.render(createElement(Consumer, { turns })));
  await show(initial);

  const keysIn = (frame: TurnSteps | undefined, turn: IdEntry) => {
    const held = frame?.work.get(turn);

    return held?.status === "ready" ? held.data.steps.map((one) => one.key) : held?.status;
  };
  const latest = (turn: IdEntry) => seen.at(-1)?.work.get(turn);

  return {
    seen,
    keysIn,
    keys: (turn: IdEntry) => keysIn(seen.at(-1), turn),
    texts: (turn: IdEntry) => {
      const held = latest(turn);

      return held?.status === "ready" ? held.data.steps.map((one) => one.text) : held?.status;
    },
    earlier: (turn: IdEntry) => {
      const held = latest(turn);

      return held?.status === "ready" ? held.data.earlier : held?.status;
    },
    show,
    loadEarlier: (turn: IdEntry) => act(async () => seen.at(-1)?.loadEarlier(turn)),
    close: () => act(() => root.unmount()),
  };
}

test("a turn with older steps shows its own at once, then every older page before them in order", async () => {
  const server = serving({ turn_1: steps(7), turn_2: steps(1) });
  const shown = await following(server.connection, [server.turn("turn_1"), server.turn("turn_2")]);

  expect(shown.seen[0]?.work.get("turn_1")).toEqual({
    status: "ready",
    data: { steps: [step("s6"), step("s7")], earlier: "s6" },
  });
  expect(shown.keys("turn_1")).toEqual(numberedKeys(7));
  expect(shown.earlier("turn_1")).toBeUndefined();
  expect(shown.keys("turn_2")).toEqual(["s1"]);
  expect(server.sent).toStrictEqual([
    { method: "work.list", params: { chat: "chat_1", turn: "turn_1", before: "s6" } },
    { method: "work.list", params: { chat: "chat_1", turn: "turn_1", before: "s4" } },
    { method: "work.list", params: { chat: "chat_1", turn: "turn_1", before: "s2" } },
  ]);
  shown.close();
});

test("a turn past eight older pages says older steps are left, and reads the rest when asked", async () => {
  const server = serving({ turn_1: steps(21) });
  const shown = await following(server.connection, [server.turn("turn_1")]);

  expect(shown.keys("turn_1")).toEqual(numberedKeys(21).slice(3));
  expect(shown.earlier("turn_1")).toBe("s4");
  expect(server.befores()).toEqual([
    "work.list s20",
    "work.list s18",
    "work.list s16",
    "work.list s14",
    "work.list s12",
    "work.list s10",
    "work.list s8",
    "work.list s6",
  ]);

  await shown.loadEarlier("turn_1");

  expect(shown.keys("turn_1")).toEqual(numberedKeys(21));
  expect(shown.earlier("turn_1")).toBeUndefined();
  expect(server.befores().slice(8)).toEqual(["work.list s4", "work.list s2"]);
  shown.close();
});

test("a turn whose first older page failed keeps its own steps with older ones left, and reads again when asked", async () => {
  const server = serving({ turn_1: steps(5) });

  server.failing.add("s4");
  const shown = await following(server.connection, [server.turn("turn_1")]);

  expect(shown.keys("turn_1")).toEqual(["s4", "s5"]);
  expect(shown.earlier("turn_1")).toBe("s4");

  await shown.loadEarlier("turn_1");

  expect(shown.keys("turn_1")).toEqual(numberedKeys(5));
  expect(shown.earlier("turn_1")).toBeUndefined();
  expect(server.befores()).toEqual(["work.list s4", "work.list s4", "work.list s2"]);
  shown.close();
});

test("the latest turn keeps the steps its snapshots moved past, without reading them again", async () => {
  const held = { turn_1: steps(6) };
  const server = serving(held);
  const shown = await following(server.connection, [server.turn("turn_1")]);

  expect(shown.keys("turn_1")).toEqual(numberedKeys(6));
  expect(server.befores()).toEqual(["work.list s5", "work.list s3"]);

  held.turn_1 = [...steps(5), step("s6", "settled"), step("s7")];
  const from = shown.seen.length;
  await shown.show([server.turn("turn_1")]);

  expect(shown.seen.slice(from).map((frame) => shown.keysIn(frame, "turn_1"))).toEqual(
    shown.seen.slice(from).map(() => numberedKeys(7)),
  );
  expect(shown.texts("turn_1")).toEqual(["s1", "s2", "s3", "s4", "s5", "settled", "s7"]);

  held.turn_1 = [...held.turn_1, step("s8")];
  await shown.show([server.turn("turn_1")]);

  expect(shown.keys("turn_1")).toEqual(numberedKeys(8));
  expect(shown.earlier("turn_1")).toBeUndefined();
  expect(server.befores()).toEqual(["work.list s5", "work.list s3"]);
  shown.close();
});

function call(key: string, outcome?: "ok"): ChatsStep {
  return { key, entry: key, created_at: AT, kind: "tool", ...(outcome && { outcome }) };
}

test("a call last seen running, which the window moved past while the phone was away, is read again and not kept as running", async () => {
  const held = { turn_1: [step("s1"), call("c1"), call("c2")] };
  const server = serving(held);
  const outcomes = (shown: Awaited<ReturnType<typeof following>>) => {
    const work = shown.seen.at(-1)?.work.get("turn_1");

    return work?.status === "ready" ? work.data.steps.map((one) => one.outcome) : work?.status;
  };
  const before = await following(server.connection, [server.turn("turn_1")]);
  expect(outcomes(before)).toEqual([undefined, undefined, undefined]);
  before.close();

  held.turn_1 = [step("s1"), call("c1", "ok"), call("c2", "ok"), step("s4")];
  const after = await following(server.connection, [server.turn("turn_1")]);

  expect(after.keys("turn_1")).toEqual(["s1", "c1", "c2", "s4"]);
  expect(outcomes(after)).toEqual([undefined, "ok", "ok", undefined]);
  after.close();
});

test("an older page with a call still running is read again when the turn moves on, keeps what it showed if that fails, and is left alone once the call ended", async () => {
  const held = { turn_1: [call("c1"), step("s2"), step("s3")] };
  const server = serving(held);
  const shown = await following(server.connection, [server.turn("turn_1")]);
  expect(server.befores()).toEqual(["work.list s2"]);

  held.turn_1 = [call("c1", "ok"), step("s2"), step("s3")];
  server.failing.add("s2");
  await shown.show([server.turn("turn_1")]);
  expect(shown.keys("turn_1")).toEqual(["c1", "s2", "s3"]);

  await shown.show([server.turn("turn_1")]);
  const work = shown.seen.at(-1)?.work.get("turn_1");
  expect(work?.status === "ready" && work.data.steps[0]?.outcome).toBe("ok");

  await shown.show([server.turn("turn_1")]);
  expect(server.befores()).toEqual(["work.list s2", "work.list s2", "work.list s2"]);
  shown.close();
});

test("a chat opened again shows the older pages it read in its first render, and reads none of them again", async () => {
  const server = serving({ turn_1: steps(7), turn_2: steps(5) });
  const turns = [server.turn("turn_1"), server.turn("turn_2")];
  const first = await following(server.connection, turns);

  expect(first.keys("turn_1")).toEqual(numberedKeys(7));
  first.close();
  server.sent.length = 0;

  const again = await following(server.connection, turns);

  expect(again.keysIn(again.seen[0], "turn_1")).toEqual(numberedKeys(7));
  expect(again.keysIn(again.seen[0], "turn_2")).toEqual(numberedKeys(5));
  expect(server.sent).toEqual([]);
  again.close();
});

test("an older page read while one of its calls was open is read again when the chat is opened again", async () => {
  const call: ChatsStep = { key: "s1", entry: "s1", created_at: AT, kind: "tool" };
  const held = { turn_1: [call, ...steps(4).slice(1)] };
  const server = serving(held);
  const first = await following(server.connection, [server.turn("turn_1")]);
  first.close();

  held.turn_1 = [{ ...call, outcome: "ok" }, ...steps(4).slice(1)];
  const again = await following(server.connection, [server.turn("turn_1")]);
  const work = again.seen.at(-1)?.work.get("turn_1");

  expect(work?.status === "ready" ? work.data.steps[0]?.outcome : undefined).toBe("ok");
  again.close();
});

test("turning brief on reads the older pages again in the brief form and never shows full steps meanwhile", async () => {
  const server = serving({ turn_1: steps(5) });
  const forms = { full: [server.turn("turn_1")], brief: [server.turn("turn_1", true)] };
  const seen: { brief: boolean; texts: (string | undefined)[] }[] = [];

  function Consumer({ brief }: { readonly brief: boolean }) {
    const turns = brief ? forms.brief : forms.full;
    const held = useTurnSteps(server.connection, "chat_1", turns, { brief }).work.get("turn_1");

    return createElement(Shown<{ brief: boolean; texts: (string | undefined)[] }>, {
      seen,
      frame: {
        brief,
        texts: held?.status === "ready" ? held.data.steps.map((one) => one.text) : [],
      },
    });
  }

  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Consumer, { brief: false })));

  expect(seen.at(-1)?.texts).toEqual(numberedKeys(5));

  await act(async () => root.render(createElement(Consumer, { brief: true })));

  expect(seen.at(-1)?.texts).toEqual(Array.from({ length: 5 }, () => "brief"));
  const mixed = seen.filter((each) => each.brief && each.texts.some((text) => text !== "brief"));
  expect(mixed).toEqual([]);
  expect(server.befores()).toEqual([
    "work.list s4",
    "work.list s2",
    "work.list s4",
    "work.list s2",
  ]);
  act(() => root.unmount());
});

async function readingEarlierTurns(options?: WorkReadOptions) {
  const server = serving({});
  const snapshot: ChatsChange = {
    read_through: "1",
    chat: { id: "chat_1", title: "Chat", held: false },
    turns: [server.turn("turn_1")],
    runs: [],
    earlier: "turn_1",
    inbox: [],
  };
  const seen: TranscriptTurns[] = [];

  function Consumer() {
    return createElement(Shown<TranscriptTurns>, {
      seen,
      frame: useTranscriptTurns(server.connection, "chat_1", snapshot, options),
    });
  }

  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Consumer)));
  await act(async () => seen.at(-1)?.loadEarlier?.());
  act(() => root.unmount());

  return { sent: server.sent, turns: seen.at(-1)?.turns.map((turn) => turn.id) };
}

test("the earlier turns are read with brief: true when brief, and with no brief otherwise", async () => {
  const brief = await readingEarlierTurns({ brief: true });

  expect(brief.turns).toEqual(["turn_0", "turn_1"]);
  expect(brief.sent).toStrictEqual([
    { method: "turns.list", params: { chat: "chat_1", before: "turn_1", brief: true } },
  ]);

  const full = await readingEarlierTurns();

  expect(full.turns).toEqual(["turn_0", "turn_1"]);
  expect(full.sent).toStrictEqual([
    { method: "turns.list", params: { chat: "chat_1", before: "turn_1" } },
  ]);
});

test("the turns are watched with brief: true when brief, and with no brief otherwise", async () => {
  const server = serving({});

  function Consumer({ brief }: { readonly brief: boolean }) {
    useTurnsFeed(server.connection, "chat_1", 0, { brief });

    return null;
  }

  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Consumer, { brief: true })));
  await act(async () => root.render(createElement(Consumer, { brief: false })));
  act(() => root.unmount());

  expect(server.sent).toStrictEqual([
    { method: "turns.watch", params: { chat: "chat_1", brief: true } },
    { method: "turns.watch", params: { chat: "chat_1" } },
  ]);
});

test("trying again after the turns watch failed watches again, from loading", async () => {
  let watches = 0;
  const stub = {
    state: { get: () => ({ kind: "open" as const }), subscribe: () => () => undefined },
    watch: () => ({
      [Symbol.asyncIterator]: () => ({
        next: () => {
          watches += 1;

          return watches === 1
            ? Promise.reject(new Error("connect ECONNREFUSED"))
            : new Promise<never>(() => undefined);
        },
      }),
    }),
  };
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal stub for the one watch the hook opens.
  const connection = stub as unknown as Connection;
  const seen: string[] = [];

  function Consumer({ attempt }: { readonly attempt: number }) {
    seen.push(useTurnsFeed(connection, "chat_1", attempt).status);

    return null;
  }

  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Consumer, { attempt: 0 })));

  expect(seen.at(-1)).toBe("error");

  act(() => root.render(createElement(Consumer, { attempt: 1 })));

  expect(seen.at(-1)).toBe("loading");
  act(() => root.unmount());
});

test("useTranscriptTurns and useTurnSteps preserve referential identity for unchanged turns and retry failed older pages after reconnect", async () => {
  const listeners = new Set<() => void>();
  let connState: { readonly kind: "open" | "away" } = { kind: "open" };
  const server = serving({ turn_1: steps(5), turn_2: steps(2) });
  server.failing.add("s4");

  const reconnecting = {
    ...server.connection,
    state: {
      get: () => connState,
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
  };
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal connection wrapper with controllable state transitions.
  const connection = reconnecting as unknown as Connection;

  const t1 = server.turn("turn_1");
  const t2 = server.turn("turn_2");
  const snapshot1: ChatsChange = {
    read_through: "1",
    chat: { id: "chat_1", title: "Chat", held: false },
    turns: [t1, t2],
    runs: [],
    inbox: [],
  };
  const snapshot2: ChatsChange = {
    ...snapshot1,
    live: { run: "run_1", items: [{ id: "live_1", kind: "text", text: "hi" }] },
  };

  const frames: { readonly turns: TranscriptTurns; readonly steps: TurnSteps }[] = [];
  function Consumer({ snapshot }: { readonly snapshot: ChatsChange }) {
    const turns = useTranscriptTurns(connection, "chat_1", snapshot);
    const work = useTurnSteps(connection, "chat_1", turns.turns);
    frames.push({ turns, steps: work });
    return null;
  }

  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Consumer, { snapshot: snapshot1 })));
  const firstFrame = frames.at(-1);
  expect(firstFrame?.turns.turns).toBe(snapshot1.turns);
  expect(firstFrame?.turns.runs).toBe(snapshot1.runs);
  const settledFeed = firstFrame?.steps.work.get("turn_2");
  expect(settledFeed?.status === "ready" ? settledFeed.data.steps : undefined).toBe(t2.steps);

  await act(async () => root.render(createElement(Consumer, { snapshot: snapshot2 })));
  const secondFrame = frames.at(-1);
  expect(secondFrame?.turns.turns).toBe(snapshot1.turns);
  expect(secondFrame?.steps.work.get("turn_2")).toBe(settledFeed);

  await act(async () => {
    connState = { kind: "away" };
    for (const l of listeners) l();
    connState = { kind: "open" };
    for (const l of listeners) l();
  });

  const recovered = frames.at(-1)?.steps.work.get("turn_1");
  expect(
    recovered?.status === "ready" ? recovered.data.steps.map((s) => s.key) : undefined,
  ).toEqual(numberedKeys(5));
  act(() => root.unmount());
});
