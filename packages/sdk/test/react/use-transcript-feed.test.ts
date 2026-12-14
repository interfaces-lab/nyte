// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "../../src/connect/index.ts";
import type { ChatsStep, ChatsWorkChange, IdEntry } from "../../src/server/client.ts";
import type { Document } from "happy-dom";
import { act, createElement, useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, test } from "vitest";
import { useTurnsFeed } from "../../src/react/use-feed.ts";
import { useTurnSteps } from "../../src/react/use-transcript-feed.ts";
import type { TurnSteps } from "../../src/react/use-transcript-feed.ts";
import type { WorkReadOptions } from "../../src/react/use-feed.ts";

declare const document: Document;
declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const PAGE = 2;

function step(key: string, text = key): ChatsStep {
  return { key, entry: key, created_at: "2026-12-11T16:58:00.000Z", kind: "text", text };
}

function steps(count: number): ChatsStep[] {
  return Array.from({ length: count }, (_, index) => step(`s${String(index + 1)}`));
}

function serving(held: Record<IdEntry, ChatsStep[]>) {
  const listed: (string | undefined)[] = [];
  const asked: string[] = [];
  const failing = new Set<string>();
  const watchers = new Map<string, (snapshot: ChatsWorkChange) => void>();

  const page = (turn: IdEntry, before: string | undefined, brief: boolean): ChatsWorkChange => {
    const all = held[turn] ?? [];
    const end = before === undefined ? all.length : all.findIndex((one) => one.key === before);
    const start = Math.max(0, end - PAGE);
    const shown = all.slice(start, end);

    return {
      steps: brief ? shown.map((one) => ({ ...one, text: "brief" })) : shown,
      earlier: start > 0 ? all[start]?.key : undefined,
    };
  };

  const stub = {
    state: { get: () => ({ kind: "open" as const }), subscribe: () => () => undefined },
    call: (method: string, params: { turn: IdEntry; before?: string; brief?: boolean }) => {
      listed.push(params.before);
      asked.push(`${method}${params.brief === true ? " brief" : ""}`);

      return params.before !== undefined && failing.delete(params.before)
        ? Promise.reject(new Error("socket closed"))
        : Promise.resolve(page(params.turn, params.before, params.brief === true));
    },
    watch: (
      method: string,
      params: { turn: IdEntry; brief?: boolean },
      call: { signal: AbortSignal },
    ) => {
      asked.push(`${method}${params.brief === true ? " brief" : ""}`);

      return {
        [Symbol.asyncIterator]: () => ({
          next: () =>
            new Promise<IteratorResult<ChatsWorkChange>>((resolve) => {
              watchers.set(`${params.turn}${params.brief === true ? " brief" : ""}`, (value) =>
                resolve({ value, done: false }),
              );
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
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal stub for the two methods the hook calls.
    connection: stub as unknown as Connection,
    listed,
    asked,
    failing,
    send: (turn: IdEntry, brief = false) =>
      act(async () =>
        watchers.get(`${turn}${brief ? " brief" : ""}`)?.(page(turn, undefined, brief)),
      ),
  };
}

async function following(
  connection: Connection,
  turns: readonly IdEntry[],
  options?: WorkReadOptions,
) {
  const seen: TurnSteps[] = [];

  function Consumer() {
    seen.push(useTurnSteps(connection, "chat_1", turns, options));

    return null;
  }

  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Consumer)));

  return {
    seen,
    keys: (turn: IdEntry) => {
      const held = seen.at(-1)?.work.get(turn);

      return held?.status === "ready" ? held.data.steps.map((one) => one.key) : held?.status;
    },
    earlier: (turn: IdEntry) => {
      const held = seen.at(-1)?.work.get(turn);

      return held?.status === "ready" ? held.data.earlier : undefined;
    },
    close: () => act(() => root.unmount()),
  };
}

test("a settled turn longer than a page stays loading until every page is read, then holds them all in order", async () => {
  const server = serving({ turn_1: steps(5), turn_2: [] });
  const shown = await following(server.connection, ["turn_1", "turn_2"]);

  expect(shown.keys("turn_1")).toEqual(["s1", "s2", "s3", "s4", "s5"]);
  expect(shown.earlier("turn_1")).toBeUndefined();
  expect(server.listed).toEqual([undefined, "s4", "s2"]);

  const partial = shown.seen.filter((each) => {
    const held = each.work.get("turn_1");

    return held?.status === "ready" && held.data.steps.length < 5;
  });

  expect(partial).toHaveLength(0);
  shown.close();
});

test("the latest turn reads the steps before where its watch began, and keeps those the watch moves past", async () => {
  const held = { turn_1: steps(6) };
  const server = serving(held);
  const shown = await following(server.connection, ["turn_1"]);

  expect(shown.keys("turn_1")).toBe("loading");

  await server.send("turn_1");

  expect(shown.keys("turn_1")).toEqual(["s1", "s2", "s3", "s4", "s5", "s6"]);
  expect(server.listed).toEqual(["s5", "s3"]);

  held.turn_1 = [...held.turn_1.slice(0, 5), step("s6", "settled"), step("s7")];
  await server.send("turn_1");

  expect(shown.keys("turn_1")).toEqual(["s1", "s2", "s3", "s4", "s5", "s6", "s7"]);
  const latest = shown.seen.at(-1)?.work.get("turn_1");

  expect(latest?.status === "ready" && latest.data.steps[5]?.text).toBe("settled");
  expect(server.listed).toEqual(["s5", "s3"]);
  shown.close();
});

test("a turn past eight pages, or one whose page failed, says older steps are left and reads on when asked", async () => {
  const server = serving({ long: steps(19), cut: steps(5), turn_3: [] });

  server.failing.add("s2");
  const shown = await following(server.connection, ["long", "cut", "turn_3"]);

  expect(shown.keys("long")).toHaveLength(16);
  expect(shown.earlier("long")).toBe("s4");
  expect(shown.keys("cut")).toEqual(["s2", "s3", "s4", "s5"]);
  expect(shown.earlier("cut")).toBe("s2");

  await act(() => shown.seen.at(-1)?.loadEarlier("long"));
  await act(() => shown.seen.at(-1)?.loadEarlier("cut"));

  expect(shown.keys("long")).toHaveLength(19);
  expect(shown.earlier("long")).toBeUndefined();
  expect(shown.keys("cut")).toEqual(["s1", "s2", "s3", "s4", "s5"]);
  expect(shown.earlier("cut")).toBeUndefined();
  shown.close();
});

test("brief steps are read and watched in the brief form, and the default reads the full one", async () => {
  const briefly = serving({ turn_1: steps(3), turn_2: steps(3) });
  const brief = await following(briefly.connection, ["turn_1", "turn_2"], { brief: true });

  await briefly.send("turn_2", true);

  expect(brief.keys("turn_1")).toEqual(["s1", "s2", "s3"]);
  expect(brief.keys("turn_2")).toEqual(["s1", "s2", "s3"]);
  expect(new Set(briefly.asked)).toEqual(new Set(["work.watch brief", "work.list brief"]));
  const texts = brief.seen.flatMap((each) =>
    [...each.work.values()].flatMap((held) =>
      held.status === "ready" ? held.data.steps.map((one) => one.text) : [],
    ),
  );
  expect(new Set(texts)).toEqual(new Set(["brief"]));
  brief.close();

  const fully = serving({ turn_1: steps(3), turn_2: steps(3) });
  const full = await following(fully.connection, ["turn_1", "turn_2"]);

  await fully.send("turn_2");

  expect(full.keys("turn_2")).toEqual(["s1", "s2", "s3"]);
  expect(new Set(fully.asked)).toEqual(new Set(["work.watch", "work.list"]));
  full.close();
});

test("turning brief on reads every turn again in the brief form and never shows the full steps meanwhile", async () => {
  const server = serving({ turn_1: steps(3), turn_2: steps(3) });
  const seen: { brief: boolean; texts: (string | undefined)[] }[] = [];
  let shorten = (): void => undefined;

  function Consumer() {
    const [brief, setBrief] = useState(false);

    shorten = () => setBrief(true);
    const { work } = useTurnSteps(server.connection, "chat_1", ["turn_1", "turn_2"], { brief });
    seen.push({
      brief,
      texts: [...work.values()].flatMap((held) =>
        held.status === "ready" ? held.data.steps.map((one) => one.text) : [],
      ),
    });

    return null;
  }

  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Consumer)));
  await server.send("turn_2");

  expect(seen.at(-1)?.texts).toEqual(["s1", "s2", "s3", "s1", "s2", "s3"]);

  await act(async () => shorten());
  await server.send("turn_2", true);

  expect(seen.at(-1)?.texts).toEqual(Array.from({ length: 6 }, () => "brief"));
  const mixed = seen.filter((each) => each.brief && each.texts.some((text) => text !== "brief"));
  expect(mixed).toHaveLength(0);
  act(() => root.unmount());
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
  let retry = (): void => undefined;

  function Consumer() {
    const [attempt, setAttempt] = useState(0);

    retry = () => setAttempt(attempt + 1);
    seen.push(useTurnsFeed(connection, "chat_1", attempt).status);

    return null;
  }

  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Consumer)));

  expect(seen.at(-1)).toBe("error");

  act(() => retry());

  expect(seen.at(-1)).toBe("loading");
  act(() => root.unmount());
});
