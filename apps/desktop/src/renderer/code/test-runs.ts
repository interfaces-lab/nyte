import type { Connection } from "@nyte-ai/sdk/connect";
import type {
  CodeAnswer,
  Events,
  Result,
  TestsCovered,
  TestsDeclares,
  TestsFailure,
  TestsListed,
  TestsOutcome,
} from "@nyte-ai/sdk/server";
import { createContext, use, useSyncExternalStore } from "react";
import { errorMessage } from "../../shared/error-message.ts";
import { unavailableReason, uncheckedNote } from "../language/engine.ts";
import { listenerSet } from "../lib/listener-set.ts";
import { baseName, plural } from "./format.ts";

type RunResult = Result<"tests.follow">;

/** The tests `tests.list` says a file declares. */
export interface TestFile {
  readonly tests: readonly TestsDeclares[];
  /** Selects the file's tests, where its runner runs more than the file. */
  readonly run: string | undefined;
  readonly inside: string;
  readonly answer: CodeAnswer;
}

/** What the last run that asked for a test says of it. */
export interface TestMark {
  /** `unread` is a test that was asked for and that the run has no result for. */
  readonly state: TestsOutcome | "unread";
  readonly why?: string;
  readonly failures: readonly TestsFailure[];
  /** Names the text of its file that ran. */
  readonly version: string | undefined;
}

export type TestState = TestMark["state"] | "running" | "waiting";

/** What was asked to run: a file's tests, or one of them. */
export interface AskedTests {
  readonly path: string;
  readonly test?: { readonly name: string; readonly run: string };
  readonly cover: boolean;
}

export interface TestRun {
  readonly asked: AskedTests;
  readonly phase: "running" | "ended" | "stopped" | "failed";
  /** The names of the listed tests it runs. */
  readonly names: ReadonlySet<string>;
  /** The runner says how each test goes while it runs. */
  readonly each: boolean;
  readonly live: ReadonlyMap<string, TestsOutcome | "running">;
  readonly result?: RunResult;
  readonly error?: string;
  /** The open files with unsaved text, which the run did not read. */
  readonly unsaved: readonly string[];
  /** Names the text its file had when it began. */
  readonly version: string | undefined;
}

export interface TestCoverage {
  readonly files: readonly TestsCovered[];
  readonly versions: Readonly<Record<string, string>>;
}

interface DocumentText {
  readonly dirty: boolean;
  readonly disk: string;
}

export interface OpenDocument {
  /** Saves the text when some of it is unsaved. */
  readonly save: () => Promise<void>;
}

export interface TestRunsState {
  readonly files: ReadonlyMap<string, TestFile>;
  readonly marks: ReadonlyMap<string, ReadonlyMap<string, TestMark>>;
  readonly documents: ReadonlyMap<string, DocumentText>;
  readonly run?: TestRun;
  readonly coverage?: TestCoverage;
  /** The failures the owner sent to the agent. */
  readonly sent: ReadonlySet<TestsFailure>;
}

/** Which commands for tests have something to act on. */
export interface TestCommands {
  readonly running: boolean;
  readonly ran: boolean;
  readonly covered: boolean;
}

const NOTHING: TestRunsState = {
  files: new Map(),
  marks: new Map(),
  documents: new Map(),
  sent: new Set(),
};

const NO_MARKS: ReadonlyMap<string, TestMark> = new Map();

const OUTCOMES: TestsOutcome[] = ["failed", "passed", "skipped"];

export function askedLabel(asked: AskedTests): string {
  return asked.test?.name ?? baseName(asked.path);
}

/** Says that a file's text is the one a result is about. */
export function resultHolds(
  state: Pick<TestRunsState, "documents">,
  path: string,
  version: string | undefined,
): boolean {
  const held = state.documents.get(path);

  return held === undefined || (!held.dirty && version !== undefined && held.disk === version);
}

export function testState(
  state: TestRunsState,
  path: string,
  test: TestsDeclares,
): TestState | undefined {
  const { run } = state;

  if (run?.phase === "running" && run.asked.path === path && run.names.has(test.name)) {
    return run.live.get(test.name) ?? (run.each && run.live.size > 0 ? "waiting" : "running");
  }

  return state.marks.get(path)?.get(test.name)?.state;
}

/** The failures to show in a file: the last run's, and those of tests no later run asked for. */
export function failuresIn(state: TestRunsState, path: string): readonly TestsFailure[] {
  const found = new Set<TestsFailure>(state.run?.result?.failures);

  for (const marks of state.marks.values()) {
    for (const mark of marks.values()) {
      for (const failure of mark.failures) found.add(failure);
    }
  }

  return [...found].filter((failure) => failure.path === path && failure.line !== undefined);
}

export function testAt(file: TestFile | undefined, line: number): TestsDeclares | undefined {
  return file?.tests.findLast((test) => test.line <= line && line <= test.end);
}

/** What the last run did not run or could not read, in the engine's words. */
export function runNotes(run: TestRun): readonly string[] {
  const notes: string[] = [];

  if (run.phase === "stopped") notes.push("Stopped before the run ended.");
  if (run.error !== undefined) notes.push(`Can't run: ${run.error}`);
  const unavailable = unavailableReason(run.result?.answer);
  const partial = uncheckedNote(run.result?.answer);

  if (unavailable !== undefined) notes.push(`Unavailable: ${unavailable}`);
  if (partial !== undefined) notes.push(partial);
  if (run.unsaved.length > 0) {
    notes.push(
      `Ran without the unsaved changes in ${run.unsaved.slice(0, 3).join(", ")}${run.unsaved.length > 3 ? ` and ${plural(run.unsaved.length - 3, "more file")}` : ""}.`,
    );
  }

  return notes;
}

/** What the last run came to, in a few words. A run that did not finish never reads as a pass. */
export function runSummary(run: TestRun): string {
  if (run.phase === "running") {
    const ended = [...run.live.values()].filter((state) => state !== "running").length;

    return ended === 0
      ? `Running ${askedLabel(run.asked)}…`
      : `Running ${askedLabel(run.asked)}… ${String(ended)} done`;
  }
  if (run.phase === "stopped") return "Stopped";
  if (run.phase === "failed" || run.result === undefined) return "Couldn't run";
  const { counts, failures, answer } = run.result;

  if (answer.state === "unavailable") return "Unavailable";
  const leftOut = run.asked.test !== undefined && counts.passed + counts.failed > 0;
  const parts = OUTCOMES.filter(
    (outcome) => counts[outcome] > 0 && !(leftOut && outcome === "skipped"),
  ).map((outcome) => `${String(counts[outcome])} ${outcome}`);

  if (failures.some((failure) => failure.kind === "build")) parts.unshift("Build failed");
  if (failures.some((failure) => failure.kind === "run")) parts.unshift("Failed to run");
  if (parts.length === 0) parts.push("No tests ran");
  if (answer.state === "partial") parts.push("partial");

  return parts.join(", ");
}

/** Says that a run needs a look: something failed, or not everything ran and was read. */
export function needsLook(run: TestRun): boolean {
  return (
    run.phase === "failed" ||
    (run.phase === "ended" &&
      (run.result === undefined ||
        run.result.failures.length > 0 ||
        run.result.answer.state !== "complete"))
  );
}

/** A failure as the message that sends it to an agent, with what it takes to run it again. */
export function failureMessage(
  folder: string,
  run: { readonly asked: AskedTests; readonly result: RunResult | undefined },
  failure: TestsFailure,
  current: boolean,
): string {
  const { asked, result } = run;
  const what =
    failure.kind === "build"
      ? `The tests of ${failure.suite ?? asked.path} did not build`
      : failure.kind === "run"
        ? `${failure.suite ?? asked.path} failed outside any test`
        : `${failure.name ?? "A test"} failed`;
  const place =
    failure.line === undefined
      ? failure.path
      : `${failure.path}:${String(failure.line)}${failure.column === undefined ? "" : `:${String(failure.column)}`}`;
  const command = result?.runs[0];
  const lines = [`${what} in ${folder}:`, "", place, failure.message];

  if (failure.cut !== undefined) lines.push(`(${plural(failure.cut, "more line")} not shown)`);
  if (command !== undefined) lines.push("", `Ran in ${command.folder}: ${command.command}`);
  if (!current) lines.push("", `${failure.path} has changed since the run.`);
  const partial = uncheckedNote(result?.answer);

  if (partial !== undefined) lines.push("", partial);

  return lines.join("\n");
}

function parentFolder(path: string): string {
  const slash = path.lastIndexOf("/");

  return slash < 0 ? "." : path.slice(0, slash);
}

/** Holds the tests of a window's open files, the run the owner asked for last, and its results. */
export class TestRuns {
  private readonly connection: Connection;

  private readonly folder: string;

  private readonly listeners = listenerSet();

  private state: TestRunsState = NOTHING;

  private acts: TestCommands = { running: false, ran: false, covered: false };

  private readonly open = new Map<string, readonly OpenDocument[]>();

  private readonly runByFailure = new WeakMap<TestsFailure, TestRun>();

  private readonly asking = new Map<string, AbortController>();

  private going: AbortController | undefined;

  private before: TestRunsState["marks"] = NOTHING.marks;

  constructor(connection: Connection, folder: string) {
    this.connection = connection;
    this.folder = folder;
  }

  readonly subscribe = (listener: () => void): (() => void) => this.listeners.subscribe(listener);

  readonly get = (): TestRunsState => this.state;

  readonly commands = (): TestCommands => this.acts;

  /** An older server has neither method, and the editor then has no controls for tests. */
  get supported(): boolean {
    return this.connection.supports("tests.list") && this.connection.supports("tests.follow");
  }

  opened(path: string, document: OpenDocument): () => void {
    this.open.set(path, [...(this.open.get(path) ?? []), document]);

    return () => {
      const others = (this.open.get(path) ?? []).filter((held) => held !== document);

      if (others.length > 0) {
        this.open.set(path, others);

        return;
      }
      this.open.delete(path);
      this.asking.get(path)?.abort();
      this.asking.delete(path);
      const files = new Map(this.state.files);
      const documents = new Map(this.state.documents);

      files.delete(path);
      documents.delete(path);
      this.publish({ files, documents });
    };
  }

  /** Saves the open files among these that have unsaved text, for what reads the disk. */
  async save(paths: readonly string[]): Promise<void> {
    await Promise.all(
      paths.flatMap((path) => (this.open.get(path) ?? []).map((held) => held.save())),
    );
  }

  /** Takes what the server says of an open file's text. */
  text(path: string, text: DocumentText): void {
    this.publish({
      documents: new Map(this.state.documents).set(path, { dirty: text.dirty, disk: text.disk }),
    });
  }

  /** Lists the tests of a file. Nothing runs. */
  async list(path: string): Promise<TestFile | undefined> {
    if (!this.supported) return undefined;
    this.asking.get(path)?.abort();
    const controller = new AbortController();

    this.asking.set(path, controller);
    try {
      const { tests, run, inside, answer } = await this.connection.call(
        "tests.list",
        { folder: this.folder, path },
        { signal: controller.signal },
      );
      const file: TestFile = { tests: [...tests], run, inside: inside ?? " > ", answer };

      if (controller.signal.aborted) return undefined;
      if (this.open.has(path)) this.publish({ files: new Map(this.state.files).set(path, file) });

      return file;
    } catch {
      return undefined;
    } finally {
      if (this.asking.get(path) === controller) this.asking.delete(path);
    }
  }

  /** Lists the tests of an open file again after an edit, when its name says that it may have some. */
  relist(path: string): void {
    const file = this.state.files.get(path);

    if (file !== undefined && file.answer.checked === undefined) return;
    void this.list(path);
  }

  /** Runs what is asked, in place of a run that is going. It saves the file first, since a runner reads the disk. */
  async start(asked: AskedTests): Promise<void> {
    this.stop();
    const controller = new AbortController();
    const { signal } = controller;

    this.before = this.state.marks;
    this.going = controller;
    const unsaved = [...this.state.documents]
      .filter(([path, text]) => text.dirty && path !== asked.path)
      .map(([path]) => path);

    this.begin(asked, unsaved, this.state.files.get(asked.path));
    try {
      await this.save([asked.path]);
      const file = (await this.list(asked.path)) ?? this.state.files.get(asked.path);

      if (signal.aborted) return;
      this.begin(asked, unsaved, file);
      const select = asked.test?.run ?? file?.run;
      const steps = this.connection
        .watch(
          "tests.follow",
          {
            folder: this.folder,
            paths: [asked.path],
            list: OUTCOMES,
            ...(select === undefined ? {} : { run: select }),
            ...(asked.cover ? { missed: true } : {}),
          },
          { signal },
        )
        [Symbol.asyncIterator]();

      for (;;) {
        const step = await steps.next();

        if (signal.aborted) return;
        if (step.done !== true) {
          this.progress(step.value);
          continue;
        }
        if (step.value === undefined) throw new Error("the server ended the run without a result");
        this.ended(asked, file, step.value);

        return;
      }
    } catch (cause: unknown) {
      if (signal.aborted) return;
      const { run } = this.state;

      this.publish({
        marks: this.before,
        ...(run === undefined
          ? {}
          : { run: { ...run, phase: "failed" as const, error: errorMessage(cause) } }),
      });
    } finally {
      if (this.going === controller) this.going = undefined;
    }
  }

  again(): Promise<void> {
    const { run } = this.state;

    return run === undefined ? Promise.resolve() : this.start(run.asked);
  }

  /** Stops the run that is going. The tests that had ended keep how they ended. */
  stop(): void {
    const { run } = this.state;

    if (this.going === undefined) return;
    this.going.abort();
    this.going = undefined;
    if (run?.phase !== "running") return;
    const marks = new Map(this.before.get(run.asked.path));

    for (const [name, state] of run.live) {
      if (state === "running" || !run.names.has(name)) continue;
      marks.set(name, { state, failures: [], version: run.version });
    }
    this.publish({
      run: { ...run, phase: "stopped" },
      marks: new Map(this.state.marks).set(run.asked.path, marks),
    });
  }

  clearCoverage(): void {
    this.publish({ coverage: undefined });
  }

  /** Names the text of a failure's file that ran. */
  version(failure: TestsFailure): string | undefined {
    return this.runByFailure.get(failure)?.result?.versions?.[failure.path];
  }

  /** The message that sends a failure to an agent. */
  message(failure: TestsFailure): string {
    const run = this.runByFailure.get(failure);

    return failureMessage(
      this.folder,
      { asked: run?.asked ?? { path: failure.path, cover: false }, result: run?.result },
      failure,
      resultHolds(this.state, failure.path, this.version(failure)),
    );
  }

  sent(failure: TestsFailure): void {
    this.publish({ sent: new Set(this.state.sent).add(failure) });
  }

  private begin(asked: AskedTests, unsaved: readonly string[], file: TestFile | undefined): void {
    const { test, path } = asked;
    const names = new Set(
      test === undefined
        ? file?.tests.map((listed) => listed.name)
        : [test.name, ...(file?.tests.find((listed) => listed.name === test.name)?.also ?? [])],
    );
    const marks = new Map(this.state.marks.get(path));

    for (const name of names) marks.delete(name);
    this.publish({
      marks: new Map(this.state.marks).set(path, marks),
      run: {
        asked,
        phase: "running",
        names,
        each: false,
        live: new Map(),
        unsaved,
        version: this.state.documents.get(path)?.disk,
      },
    });
  }

  private progress(step: Events<"tests.follow">): void {
    const { run } = this.state;

    if (run === undefined) return;
    const live = new Map(run.live);

    for (const began of step.began ?? []) live.set(began.name, "running");
    for (const ended of step.ended ?? []) live.set(ended.name, ended.outcome);
    this.publish({ run: { ...run, each: step.each === true, live } });
  }

  private ended(asked: AskedTests, file: TestFile | undefined, result: RunResult): void {
    const { run } = this.state;

    if (run === undefined) return;
    const { path } = asked;
    const suites = new Set([undefined, path, parentFolder(path)]);
    const matches = (row: { readonly suite?: string; readonly name?: string }, name: string) =>
      suites.has(row.suite) &&
      (row.name === name || row.name?.startsWith(`${name}${file?.inside ?? " > "}`) === true);
    const marks = new Map(this.state.marks.get(path));
    const version = result.versions?.[path];

    for (const { name } of file?.tests ?? []) {
      const rows = (result.tests ?? []).filter((row) => matches(row, name));

      if (rows.length === 0 && !run.names.has(name)) continue;
      if (
        rows.every((row) => row.outcome === "skipped") &&
        rows.length > 0 &&
        !run.names.has(name)
      ) {
        continue;
      }
      const failures = result.failures.filter(
        (failure) => failure.kind === "test" && matches(failure, name),
      );
      const state = mergeOutcomes(rows, failures);

      marks.set(name, {
        state,
        failures,
        version,
        ...(state === "unread" ? { why: whyUnread(result) } : {}),
      });
    }
    const done: TestRun = { ...run, phase: "ended", result };

    for (const failure of result.failures) this.runByFailure.set(failure, done);
    this.publish({
      run: done,
      marks: new Map(this.state.marks).set(path, marks),
      ...(asked.cover && result.coverage !== undefined
        ? { coverage: { files: result.coverage, versions: result.versions ?? {} } }
        : {}),
    });
  }

  private publish(change: {
    -readonly [Key in keyof TestRunsState]?: TestRunsState[Key] | undefined;
  }): void {
    this.state = { ...this.state, ...change };
    const { run, coverage } = this.state;
    const acts = {
      running: run?.phase === "running",
      ran: run !== undefined,
      covered: coverage !== undefined,
    };

    if (
      acts.running !== this.acts.running ||
      acts.ran !== this.acts.ran ||
      acts.covered !== this.acts.covered
    ) {
      this.acts = acts;
    }
    this.listeners.notify();
  }
}

function mergeOutcomes(
  rows: readonly TestsListed[],
  failures: readonly TestsFailure[],
): TestMark["state"] {
  if (failures.length > 0 || rows.some((row) => row.outcome === "failed")) return "failed";
  if (rows.some((row) => row.outcome === "passed")) return "passed";

  return rows.length > 0 ? "skipped" : "unread";
}

function whyUnread(result: RunResult): string {
  const kinds = new Set(result.failures.map((failure) => failure.kind));

  if (kinds.has("build")) return "The tests did not build.";
  if (kinds.has("run")) return "The file failed to run.";

  return (
    unavailableReason(result.answer) ??
    uncheckedNote(result.answer) ??
    "The run has no result for it."
  );
}

export const TestRunsContext = createContext<TestRuns | null>(null);

const NO_RUNS = { subscribe: () => () => undefined, get: () => NOTHING };

export function useTestRuns(): { readonly runs: TestRuns | null; readonly state: TestRunsState } {
  const runs = use(TestRunsContext);
  const held = runs ?? NO_RUNS;
  const state = useSyncExternalStore(held.subscribe, held.get);

  return { runs, state };
}

export function marksIn(state: TestRunsState, path: string): ReadonlyMap<string, TestMark> {
  return state.marks.get(path) ?? NO_MARKS;
}
