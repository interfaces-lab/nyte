import type { Connection } from "@nyte-ai/sdk/connect";
import { ServerError } from "@nyte-ai/sdk/server";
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
import { uncheckedNote } from "../language/engine.ts";
import { listenerSet } from "../lib/listener-set.ts";
import { baseName, plural } from "./format.ts";
import { shiftLine, shiftThrough } from "./line-shift.ts";
import type { LineChange } from "./line-shift.ts";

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
  /** The files with a result that aren't open, as the server last said they are. */
  readonly closed: ReadonlyMap<string, DocumentText>;
  readonly run?: TestRun;
  readonly coverage?: TestCoverage;
  /** Where the failures are whose text was edited since they ran. Undefined for one that is gone. */
  readonly lines: ReadonlyMap<TestsFailure, number | undefined>;
  /** The lines of each file that no test ran, as they are numbered now. */
  readonly missed: ReadonlyMap<string, readonly number[]>;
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
  closed: new Map(),
  lines: new Map(),
  missed: new Map(),
  sent: new Set(),
};

const NO_MARKS: ReadonlyMap<string, TestMark> = new Map();

const OUTCOMES: TestsOutcome[] = ["failed", "passed", "skipped"];

export function askedLabel(asked: AskedTests): string {
  return asked.test?.name ?? baseName(asked.path);
}

/** Says that a file's text is the one a result is about, as far as is known. */
export function resultHolds(
  state: Pick<TestRunsState, "documents" | "closed">,
  path: string,
  version: string | undefined,
): boolean {
  const held = state.documents.get(path) ?? state.closed.get(path);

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

/** The line a failure is on now. Undefined when it had none, or an edit took it away. */
export function lineNow(
  { lines }: Pick<TestRunsState, "lines">,
  failure: TestsFailure,
): number | undefined {
  return lines.has(failure) ? lines.get(failure) : failure.line;
}

export function testAt(file: TestFile | undefined, line: number): TestsDeclares | undefined {
  return file?.tests.findLast((test) => test.line <= line && line <= test.end);
}

const GAPS_NAMED = 3;

function describeGaps({ unchecked = [], reason }: CodeAnswer): string | undefined {
  const named = unchecked
    .slice(0, GAPS_NAMED)
    .map(({ what, why }) => `${what === "." ? "the top folder" : what} (${why})`)
    .join("; ");
  const more = unchecked.length - GAPS_NAMED;

  return named === "" ? reason : `${named}${more > 0 ? `; and ${String(more)} more` : ""}`;
}

/** What the last run did not run or could not read. */
export function runNotes(run: TestRun): readonly string[] {
  const notes: string[] = [];

  if (run.phase === "stopped") notes.push("Stopped before the run ended.");
  if (run.error !== undefined) notes.push(`Can't run: ${run.error}`);
  const answer = run.result?.answer;

  if (answer !== undefined && answer.state !== "complete") {
    const lead = answer.state === "unavailable" ? "Nothing ran" : "Not everything ran";
    const gaps = describeGaps(answer);

    notes.push(gaps === undefined ? `${lead}.` : `${lead}: ${gaps}.`);
  }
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

/** The text a failure is told by in one line: what failed, and not what was printed before it. */
export function failureLine(failure: TestsFailure): string {
  return failure.error ?? failure.message.split("\n").find((line) => line.trim() !== "") ?? "";
}

function couldNotSave(path: string, cause: unknown): Error {
  const conflict = cause instanceof ServerError && cause.code === "conflict";
  const why = errorMessage(cause);

  return new Error(
    conflict
      ? `couldn't save ${path}, which changed on disk. Open it and choose which text to keep`
      : `couldn't save ${path}: ${why.startsWith(`${path}: `) ? why.slice(path.length + 2) : why}`,
    { cause },
  );
}

function missedLines(covered: TestsCovered): readonly number[] {
  return (covered.missed ?? []).flatMap(({ line, end }) =>
    Array.from({ length: end - line + 1 }, (_, index) => line + index),
  );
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

  private readonly views = new Map<string, readonly object[]>();

  private since: Map<string, (readonly LineChange[])[]> | undefined;

  private looks = 0;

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
      void this.look();
    };
  }

  /** Notes a document that is drawn of a file, which will tell of its edits. */
  drawn(path: string, view: object): () => void {
    this.views.set(path, [...(this.views.get(path) ?? []), view]);

    return () => {
      const others = (this.views.get(path) ?? []).filter((held) => held !== view);

      if (others.length > 0) this.views.set(path, others);
      else this.views.delete(path);
    };
  }

  /** Moves what a run said of a file's lines with an edit. Each view sees every edit, and the first one's count. */
  edited(path: string, view: object, changes: readonly LineChange[]): void {
    if (this.views.get(path)?.[0] !== view) return;
    this.since?.set(path, [...(this.since.get(path) ?? []), changes]);
    const { missed } = this.state;
    const moved = failuresIn(this.state, path).flatMap((failure) => {
      const line = lineNow(this.state, failure);
      const now = line === undefined ? undefined : shiftLine(line, changes);

      return now === line ? [] : [[failure, now] as const];
    });
    const was = missed.get(path) ?? [];
    const left = was.flatMap((line) => shiftLine(line, changes) ?? []);
    const uncovered = left.join() !== was.join();

    if (moved.length === 0 && !uncovered) return;
    this.publish({
      lines: new Map([...this.state.lines, ...moved]),
      ...(uncovered ? { missed: new Map(missed).set(path, left) } : {}),
    });
  }

  /** Says that a failure names a place in a file, and not only the folder of its package. */
  opens(failure: TestsFailure): boolean {
    return (
      failure.line !== undefined ||
      failure.path !== failure.suite ||
      this.version(failure) !== undefined
    );
  }

  /** Asks the server how the files that aren't open are: those with a result, and any unsaved. */
  async look(): Promise<readonly string[]> {
    if (!this.connection.supports("documents.states")) return [];
    const { run, coverage, marks } = this.state;
    const named = [
      ...(run?.result?.failures ?? []),
      ...[...marks.values()].flatMap((held) => [...held.values()].flatMap((mark) => mark.failures)),
      ...(coverage?.files ?? []),
    ].map(({ path }) => path);
    const paths = [...new Set(named)].filter((path) => !this.open.has(path));

    this.looks += 1;
    const look = this.looks;

    try {
      const { documents } = await this.connection.call("documents.states", {
        folder: this.folder,
        ...(paths.length === 0 ? {} : { paths }),
      });
      const shut = documents.filter(({ path }) => !this.open.has(path));

      if (look === this.looks) {
        this.publish({
          closed: new Map(
            shut.map(({ path, disk, dirty }) => [path, { disk, dirty: dirty === true }]),
          ),
        });
      }

      return shut.filter(({ dirty }) => dirty === true).map(({ path }) => path);
    } catch {
      return [];
    }
  }

  /** Looks again when there is something a change on disk could put out of date. */
  changed(): void {
    const { run, coverage } = this.state;

    if ((run?.result?.failures.length ?? 0) > 0 || coverage !== undefined) void this.look();
  }

  /** Saves the files among these that have unsaved text, for what reads the disk. */
  async save(paths: readonly string[]): Promise<void> {
    const shut = paths.some((path) => !this.open.has(path)) ? await this.look() : [];

    await Promise.all(
      paths.map(async (path) => {
        try {
          if (shut.includes(path)) {
            await this.connection.call("documents.save", { folder: this.folder, path });
          }
          await Promise.all((this.open.get(path) ?? []).map((held) => held.save()));
        } catch (cause: unknown) {
          throw couldNotSave(path, cause);
        }
      }),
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
    return this.ask(path).catch(() => undefined);
  }

  /** Lists the tests of a file again when a later list took the place of the first, as after an edit. */
  async listNow(path: string): Promise<TestFile | undefined> {
    return (await this.ask(path)) ?? (await this.ask(path)) ?? this.state.files.get(path);
  }

  /** Lists the tests of a file to run some of them. When they can't be listed, that is what the run came to. */
  async listToRun(asked: AskedTests): Promise<TestFile | undefined> {
    const away = this.connection.state.get().kind === "away";

    try {
      if (away) throw new Error("the Nyte server is away");

      return await this.listNow(asked.path);
    } catch (cause: unknown) {
      this.stop();
      this.publish({
        run: {
          asked,
          phase: "failed",
          names: new Set(),
          each: false,
          live: new Map(),
          unsaved: [],
          version: undefined,
          error: errorMessage(cause),
        },
      });

      return undefined;
    }
  }

  private async ask(path: string): Promise<TestFile | undefined> {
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
    } catch (cause: unknown) {
      if (controller.signal.aborted) return undefined;
      throw cause;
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
    this.since = new Map();
    const open = [...this.state.documents]
      .filter(([path, text]) => text.dirty && path !== asked.path)
      .map(([path]) => path);

    this.begin(asked, open, this.state.files.get(asked.path));
    try {
      await this.save([asked.path]);
      const [listed, shut] = await Promise.all([this.list(asked.path), this.look()]);
      const file = listed ?? this.state.files.get(asked.path);
      const unsaved = [...open, ...shut.filter((path) => path !== asked.path)];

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
      this.cutShort("failed", errorMessage(cause));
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
    if (this.going === undefined) return;
    this.going.abort();
    this.going = undefined;
    this.cutShort("stopped");
  }

  private cutShort(phase: "stopped" | "failed", error?: string): void {
    const { run } = this.state;

    if (run?.phase !== "running") return;
    const marks = new Map(this.before.get(run.asked.path));

    for (const [name, state] of run.live) {
      if (state === "running" || !run.names.has(name)) continue;
      marks.set(name, { state, failures: [], version: run.version });
    }
    this.publish({
      run: { ...run, phase, ...(error === undefined ? {} : { error }) },
      marks: new Map(this.state.marks).set(run.asked.path, marks),
    });
  }

  clearCoverage(): void {
    this.publish({ coverage: undefined, missed: new Map() });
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
      { ...failure, line: lineNow(this.state, failure) ?? failure.line },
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

    const { since } = this;
    const now = (path: string, line: number): number | undefined =>
      shiftThrough(line, since?.get(path));

    this.since = undefined;
    for (const failure of result.failures) this.runByFailure.set(failure, done);
    this.publish({
      closed: new Map(),
      lines: new Map([
        ...this.state.lines,
        ...result.failures.flatMap((failure) =>
          failure.line === undefined ? [] : [[failure, now(failure.path, failure.line)] as const],
        ),
      ]),
      run: done,
      marks: new Map(this.state.marks).set(path, marks),
      ...(asked.cover && result.coverage !== undefined
        ? {
            coverage: { files: result.coverage, versions: result.versions ?? {} },
            missed: new Map(
              result.coverage.map((covered) => [
                covered.path,
                missedLines(covered).flatMap((line) => now(covered.path, line) ?? []),
              ]),
            ),
          }
        : {}),
    });
    void this.look();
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

  return describeGaps(result.answer) ?? "The run has no result for it.";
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
