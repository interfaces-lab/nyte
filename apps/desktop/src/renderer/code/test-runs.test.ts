import type { Connection } from "@nyte-ai/sdk/connect";
import { ServerError } from "@nyte-ai/sdk/server";
import type { Events, Params, Result } from "@nyte-ai/sdk/server";
import { expect, test } from "vitest";
import {
  failureLine,
  failureMessage,
  lineNow,
  marksIn,
  needsLook,
  resultHolds,
  runNotes,
  runSummary,
  TestRuns,
} from "./test-runs.ts";
import type { TestRun } from "./test-runs.ts";

const FOLDER = "/repo";
const PATH = "test/a.test.mjs";

type Follow = Result<"tests.follow">;

const NONE: Follow = {
  failures: [],
  counts: { passed: 0, failed: 0, skipped: 0 },
  runs: [],
  answer: { state: "complete", provider: "node" },
};

function server(input: {
  readonly names?: readonly { readonly name: string; readonly also?: string[] }[];
  readonly steps?: readonly Events<"tests.follow">[];
  readonly result?: Partial<Follow>;
  readonly fails?: Error;
  readonly older?: boolean;
  readonly listingFails?: Error;
  readonly away?: boolean;
  readonly documents?: readonly { path: string; disk: string; dirty?: boolean }[];
}) {
  const calls: { readonly method: string; readonly params: unknown }[] = [];
  const signals: AbortSignal[] = [];
  const asked = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  const stub = {
    state: { get: () => ({ kind: input.away === true ? "away" : "open" }) },
    supports: () => input.older !== true,
    call: (method: string, params: unknown): Promise<unknown> => {
      if (method === "documents.states") {
        return Promise.resolve({ documents: input.documents ?? [] });
      }
      calls.push({ method, params });
      if (input.listingFails !== undefined) return Promise.reject(input.listingFails);
      const tests = (input.names ?? [{ name: "adds" }]).map((held, index) => ({
        ...held,
        line: index + 1,
        end: index + 1,
        run: `^${held.name}$`,
      }));

      return Promise.resolve({
        runner: "node",
        tests,
        inside: " > ",
        answer: { state: "complete", checked: "tests" },
      } satisfies Result<"tests.list">);
    },
    async *watch(
      method: string,
      params: Params<"tests.follow">,
      { signal }: { readonly signal: AbortSignal },
    ) {
      calls.push({ method, params });
      signals.push(signal);
      asked[signals.length - 1]?.resolve();
      yield* input.steps ?? [];
      if (input.fails !== undefined) throw input.fails;
      if (input.result === undefined) {
        await new Promise((resolve) => {
          signal.addEventListener("abort", resolve);
        });

        return undefined;
      }

      return { ...NONE, ...input.result };
    },
  };

  return {
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the two calls a run makes, answered by the test
    connection: stub as unknown as Connection,
    calls,
    signals,
    asked: asked.map((once) => once.promise),
  };
}

const states = (runs: TestRuns): Record<string, string> =>
  Object.fromEntries([...marksIn(runs.get(), PATH)].map(([name, mark]) => [name, mark.state]));

test("a result without a suite is the asked file's, a group is what is in it, and a test the run says nothing of is not run", async () => {
  const { connection } = server({
    names: [{ name: "adds" }, { name: "outer" }, { name: "adds more" }, { name: "gone" }],
    result: {
      tests: [
        { name: "adds", outcome: "passed" },
        { name: "outer > one", outcome: "passed" },
        { name: "outer > two", outcome: "failed" },
        { name: "adds more", outcome: "skipped" },
        { suite: "test/b.test.mjs", name: "gone", outcome: "passed" },
      ],
      answer: {
        state: "partial",
        unchecked: [{ what: ".", why: "node timed out after 5 s while gone ran" }],
      },
    },
  });
  const runs = new TestRuns(connection, FOLDER);

  await runs.start({ path: PATH, cover: false });
  expect(states(runs)).toEqual({
    adds: "passed",
    outer: "failed",
    "adds more": "skipped",
    gone: "unread",
  });
  expect(marksIn(runs.get(), PATH).get("gone")?.why).toBe(
    "the top folder (node timed out after 5 s while gone ran)",
  );
});

test("one test's run leaves what is known of the others, and marks the tests that run with it", async () => {
  const names = [{ name: "adds", also: ["outer > adds"] }, { name: "outer > adds" }, { name: "b" }];
  const { connection } = server({
    names,
    result: {
      tests: [
        { name: "adds", outcome: "passed" },
        { name: "outer > adds", outcome: "passed" },
        { name: "b", outcome: "skipped" },
      ],
      counts: { passed: 2, failed: 0, skipped: 1 },
    },
  });
  const runs = new TestRuns(connection, FOLDER);

  await runs.start({ path: PATH, test: { name: "adds", run: "^adds$" }, cover: false });
  expect(states(runs)).toEqual({ adds: "passed", "outer > adds": "passed" });
  const { run } = runs.get();

  expect(run === undefined ? "" : runSummary(run)).toBe("2 passed");
});

test("a run saves its file first, and names the open files it does not read as they are", async () => {
  const { connection, calls } = server({
    result: {},
    documents: [
      { path: "src/shut.mjs", disk: "1", dirty: true },
      { path: "src/clean.mjs", disk: "1" },
    ],
  });
  const runs = new TestRuns(connection, FOLDER);

  runs.opened(PATH, {
    save: () => {
      calls.push({ method: "save", params: PATH });

      return Promise.resolve();
    },
  });
  runs.text(PATH, { dirty: true, disk: "1" });
  runs.text("src/a.mjs", { dirty: true, disk: "1" });
  await runs.start({ path: PATH, cover: true });
  expect(calls).toEqual([
    { method: "save", params: PATH },
    { method: "tests.list", params: { folder: FOLDER, path: PATH } },
    {
      method: "tests.follow",
      params: {
        folder: FOLDER,
        paths: [PATH],
        list: ["failed", "passed", "skipped"],
        missed: true,
      },
    },
  ]);
  const { run } = runs.get();

  expect(run === undefined ? [] : runNotes(run)).toEqual([
    "Ran without the unsaved changes in src/a.mjs, src/shut.mjs.",
  ]);
});

test("a file that can't be saved is not run, and a server that is lost says so", async () => {
  const refused = server({ result: {} });
  const runs = new TestRuns(refused.connection, FOLDER);

  let why: Error = new Error(`${PATH}: permission denied`);

  runs.opened(PATH, { save: () => Promise.reject(why) });
  await runs.start({ path: PATH, cover: false });
  expect(refused.calls).toEqual([]);
  expect(runs.get().run).toMatchObject({
    phase: "failed",
    error: `couldn't save ${PATH}: permission denied`,
  });
  why = new ServerError("conflict", `${PATH} changed since it was read`);
  await runs.start({ path: PATH, cover: false });
  expect(runs.get().run?.error).toBe(
    `couldn't save ${PATH}, which changed on disk. Open it and choose which text to keep`,
  );

  const lost = server({ fails: new Error("the connection was lost") });
  const other = new TestRuns(lost.connection, FOLDER);

  await other.start({ path: PATH, cover: false });
  const { run } = other.get();

  expect(run === undefined ? [] : [runSummary(run), needsLook(run), ...runNotes(run)]).toEqual([
    "Couldn't run",
    true,
    "Can't run: the connection was lost",
  ]);
  expect(states(other)).toEqual({});
});

test("a file open twice keeps its tests until both are closed", async () => {
  const { connection } = server({ result: {} });
  const runs = new TestRuns(connection, FOLDER);
  const save = () => Promise.resolve();
  const closeOne = runs.opened(PATH, { save });
  const closeOther = runs.opened(PATH, { save });

  await runs.list(PATH);
  closeOther();
  expect(runs.get().files.get(PATH)?.tests).toHaveLength(1);
  closeOne();
  expect(runs.get().files.has(PATH)).toBe(false);
});

test("a run asked for while another goes stops it", async () => {
  const { connection, signals, asked } = server({
    steps: [{ runner: "node", folder: "." }],
  });
  const runs = new TestRuns(connection, FOLDER);
  const first = runs.start({ path: PATH, cover: false });

  await asked[0];
  void runs.start({ path: PATH, cover: false });
  await asked[1];
  expect(signals.map((signal) => signal.aborted)).toEqual([true, false]);
  await first;
  expect(runs.get().run?.phase).toBe("running");
  runs.stop();
  expect(runs.get().run?.phase).toBe("stopped");
});

test("a test that ended before its run was stopped is of the text that ran, not of one saved since", async () => {
  const { connection, asked } = server({
    steps: [
      { runner: "node", folder: ".", each: true, ended: [{ name: "adds", outcome: "passed" }] },
    ],
  });
  const runs = new TestRuns(connection, FOLDER);

  runs.text(PATH, { dirty: false, disk: "ran" });
  void runs.start({ path: PATH, cover: false });
  await asked[0];
  await new Promise<void>((resolve) => {
    runs.subscribe(() => {
      if (runs.get().run?.live.get("adds") === "passed") resolve();
    });
  });
  runs.text(PATH, { dirty: false, disk: "saved since" });
  runs.stop();
  expect(marksIn(runs.get(), PATH).get("adds")?.version).toBe("ran");
});

test("a test that ended before the connection was lost keeps how it ended", async () => {
  const { connection } = server({
    names: [{ name: "adds" }, { name: "waits" }],
    steps: [
      {
        runner: "node",
        folder: ".",
        each: true,
        began: [{ name: "waits" }],
        ended: [{ name: "adds", outcome: "passed" }],
      },
    ],
    fails: new Error("the connection was lost"),
  });
  const runs = new TestRuns(connection, FOLDER);

  await runs.start({ path: PATH, cover: false });
  expect(runs.get().run?.phase).toBe("failed");
  expect(states(runs)).toEqual({ adds: "passed" });
});

test("a file whose tests can't be listed is not said to have none", async () => {
  const lost = new TestRuns(
    server({ listingFails: new Error("the connection closed") }).connection,
    FOLDER,
  );
  const away = server({ away: true });
  const gone = new TestRuns(away.connection, FOLDER);

  for (const [runs, why] of [
    [lost, "the connection closed"],
    [gone, "the Nyte server is away"],
  ] as const) {
    expect(await runs.listToRun({ path: PATH, cover: false })).toBeUndefined();
    const { run } = runs.get();

    expect(run === undefined ? [] : [needsLook(run), ...runNotes(run)]).toEqual([
      true,
      `Can't run: ${why}`,
    ]);
  }
  expect(away.calls).toEqual([]);
});

test("a failure and the lines no test ran follow the edits since the run began, in one of the views of a file", async () => {
  const failure = { path: PATH, line: 3, kind: "test" as const, name: "adds", message: "no" };
  const { connection, asked } = server({
    result: {
      failures: [failure],
      coverage: [
        { path: PATH, covered: 1, total: 3, unit: "lines", missed: [{ line: 5, end: 6 }] },
      ],
    },
  });
  const runs = new TestRuns(connection, FOLDER);
  const [left, right] = [{}, {}];
  const insert = (line: number, text: string) => [
    { range: { start: { line, character: 0 }, end: { line, character: 0 } }, text },
  ];
  const places = (): unknown => [lineNow(runs.get(), failure), runs.get().missed.get(PATH)];

  runs.drawn(PATH, left);
  const closeRight = runs.drawn(PATH, right);
  const run = runs.start({ path: PATH, cover: true });

  void asked[0]?.then(() => {
    for (const view of [left, right]) runs.edited(PATH, view, insert(0, "\n\n"));
  });
  await run;
  expect(places()).toEqual([5, [7, 8]]);
  for (const view of [left, right]) runs.edited(PATH, view, insert(7, "\n"));
  expect(places()).toEqual([5, [7, 9]]);
  closeRight();
  runs.edited(PATH, left, insert(0, "\n"));
  expect(places()).toEqual([6, [8, 10]]);
});

test("a result about a file that isn't open is out of date once the file on disk is another", async () => {
  const failure = { path: "src/a.mjs", line: 3, kind: "test" as const, message: "no" };
  const documents = [{ path: "src/a.mjs", disk: "ran" }];
  const { connection } = server({
    result: { failures: [failure], versions: { "src/a.mjs": "ran" } },
    documents,
  });
  const runs = new TestRuns(connection, FOLDER);
  const holds = (): boolean => resultHolds(runs.get(), failure.path, runs.version(failure));

  await runs.start({ path: PATH, cover: false });
  expect(holds()).toBe(true);
  documents[0] = { path: "src/a.mjs", disk: "another" };
  await runs.look();
  expect(holds()).toBe(false);
});

test("a failure is told by its error, and one placed at a folder opens nothing", async () => {
  const failures = [
    { path: "g/out", suite: "g/out", kind: "run" as const, message: "the package failed" },
    { path: "a.test.mjs", suite: "a.test.mjs", kind: "run" as const, message: "test failed" },
  ];
  const { connection } = server({ result: { failures, versions: { "a.test.mjs": "1" } } });
  const runs = new TestRuns(connection, FOLDER);

  await runs.start({ path: PATH, cover: false });
  expect(failures.map((failure) => runs.opens(failure))).toEqual([false, true]);
  expect(
    failureLine({
      path: PATH,
      kind: "test",
      message: "\nprinted\ncase three",
      error: "case three",
    }),
  ).toBe("case three");
  expect(failureLine({ path: PATH, kind: "test", message: "\nno\nyes" })).toBe("no");
});

test("a list that a later one took over is asked for again", async () => {
  const { connection } = server({});
  const runs = new TestRuns(connection, FOLDER);
  const first = runs.listNow(PATH);

  runs.relist(PATH);
  expect((await first)?.tests.length).toBeGreaterThan(0);
});

test("an older server is asked nothing", async () => {
  const { connection, calls } = server({ older: true });
  const runs = new TestRuns(connection, FOLDER);

  runs.relist(PATH);
  expect(await runs.list(PATH)).toBeUndefined();
  expect(calls).toEqual([]);
});

test("a failure is sent with its place, its command, and that it is out of date or partial", () => {
  const run: Pick<TestRun, "asked"> & { readonly result: Follow } = {
    asked: { path: PATH, cover: false },
    result: {
      ...NONE,
      runs: [
        {
          runner: "node",
          folder: "test",
          command: "node --test",
          exit: 1,
          counts: NONE.counts,
          elapsed_ms: 1,
        },
      ],
      answer: { state: "partial", unchecked: [{ what: "b", why: "it timed out" }] },
    },
  };

  expect(
    failureMessage(
      FOLDER,
      run,
      { path: "src/a.mjs", line: 3, column: 2, kind: "test", name: "adds", message: "no", cut: 1 },
      false,
    ),
  ).toBe(
    [
      "adds failed in /repo:",
      "",
      "src/a.mjs:3:2",
      "no",
      "(1 more line not shown)",
      "",
      "Ran in test: node --test",
      "",
      "src/a.mjs has changed since the run.",
      "",
      "Partial. Not checked: b (it timed out).",
    ].join("\n"),
  );
  expect(
    failureMessage(FOLDER, run, { path: "a.go", kind: "build", suite: "shop", message: "x" }, true),
  ).toContain("The tests of shop did not build in /repo:\n\na.go\nx");
});
