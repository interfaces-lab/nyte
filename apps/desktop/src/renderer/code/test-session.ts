import type { TestsCovered, TestsDeclares, TestsFailure } from "@nyte-ai/sdk/server";
import { adoptSheet } from "../editing/pierre-editor.ts";
import { listenerSet } from "../lib/listener-set.ts";
import type { AnnotationLines } from "./annotation-lines.ts";
import type { GutterSlots } from "./gutter-slots.ts";
import { shiftLine } from "./line-shift.ts";
import type { LineChange } from "./line-shift.ts";
import { failuresIn, resultHolds } from "./test-runs.ts";
import type { TestFile, TestRuns, TestRunsState } from "./test-runs.ts";

export interface PlacedTest {
  readonly test: TestsDeclares;
  readonly line: number;
  readonly end: number;
}

export interface DocumentTestsState {
  /** The document as it is drawn, which the controls in its gutter are slotted into. */
  readonly host: HTMLElement | undefined;
  readonly tests: readonly PlacedTest[];
  /** The lines that declare a test and are drawn now: the editor draws those in view. */
  readonly drawn: ReadonlySet<number>;
  /** The failures under each line, by the line as it is numbered now. */
  readonly failures: ReadonlyMap<number, readonly TestsFailure[]>;
}

const EMPTY: DocumentTestsState = {
  host: undefined,
  tests: [],
  drawn: new Set(),
  failures: new Map(),
};

const MISSED = "var(--diffs-editor-warning-fg)";

function missedCss(lines: readonly number[], current: boolean): string {
  if (lines.length === 0) return "";
  const every = (attribute: string): string =>
    `:is(${lines.map((line) => `[${attribute}="${String(line)}"]`).join(", ")})`;
  const color = current ? MISSED : `color-mix(in lab, transparent 60%, ${MISSED})`;

  return `
${every("data-line")}:not([data-column-number]) {
  background-image: linear-gradient(${tint(current)}, ${tint(current)});
  box-shadow: inset 2px 0 0 ${color};
}
@media (forced-colors: active) {
  ${every("data-line")}:not([data-column-number]) { border-inline-start: 2px solid Highlight; }
}`;
}

function tint(current: boolean): string {
  return `color-mix(in lab, transparent ${current ? "88%" : "95%"}, ${MISSED})`;
}

/**
 * Draws one document's tests: a slot in the gutter of each line that declares one, the failures
 * under the lines they happened on, and the lines no test ran. Lines follow the owner's edits until
 * the server lists the tests again and a run places its results anew.
 */
export class DocumentTests {
  private readonly path: string;

  private readonly runs: TestRuns;

  private readonly annotations: AnnotationLines;

  private readonly slots: GutterSlots;

  private readonly listeners = listenerSet();

  private readonly sheet: CSSStyleSheet | undefined =
    typeof CSSStyleSheet === "function" ? new CSSStyleSheet() : undefined;

  private sheetText = "";

  private state = EMPTY;

  private file: TestFile | undefined;

  private covered: TestsCovered | undefined;

  private missed: readonly number[] = [];

  private placed = new Map<TestsFailure, number | undefined>();

  constructor(path: string, runs: TestRuns, annotations: AnnotationLines, slots: GutterSlots) {
    this.path = path;
    this.runs = runs;
    this.annotations = annotations;
    this.slots = slots;
  }

  readonly subscribe = (listener: () => void): (() => void) => this.listeners.subscribe(listener);

  readonly get = (): DocumentTestsState => this.state;

  start(): () => void {
    const stop = this.runs.subscribe(() => this.follow());
    const stopSlots = this.slots.subscribe(() => {
      const { host } = this.slots;
      const drawn = this.slots.drawn("test");

      if (host !== this.state.host || drawn !== this.state.drawn) this.set({ host, drawn });
    });

    this.follow();

    return () => {
      stop();
      stopSlots();
    };
  }

  attach(host: HTMLElement): void {
    if (this.sheet !== undefined) adoptSheet(host, this.sheet);
  }

  attached(): void {
    this.annotations.set(this, this.state.failures.keys());
    requestAnimationFrame(() => setTimeout(() => this.runs.relist(this.path)));
  }

  edited(changes: readonly LineChange[]): void {
    const tests = this.state.tests.flatMap((held) => {
      const line = shiftLine(held.line, changes);

      return line === undefined
        ? []
        : [{ test: held.test, line, end: shiftLine(held.end, changes) ?? line }];
    });

    for (const [failure, line] of this.placed) {
      this.placed.set(failure, line === undefined ? undefined : shiftLine(line, changes));
    }
    this.missed = this.missed.flatMap((line) => shiftLine(line, changes) ?? []);
    this.draw(this.runs.get(), tests);
  }

  private follow(): void {
    const state = this.runs.get();
    const file = state.files.get(this.path);
    const covered = state.coverage?.files.find((row) => row.path === this.path);
    let { tests } = this.state;

    if (file !== this.file) {
      this.file = file;
      tests = (file?.tests ?? []).map((test) => ({ test, line: test.line, end: test.end }));
    }
    if (covered !== this.covered) {
      this.covered = covered;
      this.missed = (covered?.missed ?? []).flatMap(({ line, end }) =>
        Array.from({ length: end - line + 1 }, (_, index) => line + index),
      );
    }
    this.placed = new Map(
      failuresIn(state, this.path).map((failure) => [
        failure,
        this.placed.has(failure) ? this.placed.get(failure) : failure.line,
      ]),
    );
    this.draw(state, tests);
  }

  private draw(state: TestRunsState, tests: readonly PlacedTest[]): void {
    const failures = new Map<number, readonly TestsFailure[]>();

    for (const [failure, line] of this.placed) {
      if (line !== undefined) failures.set(line, [...(failures.get(line) ?? []), failure]);
    }
    const held = this.state.failures;
    const same =
      failures.size === held.size &&
      [...failures].every(
        ([line, found]) =>
          held.get(line)?.length === found.length &&
          found.every((failure, at) => failure === held.get(line)?.[at]),
      );

    if (tests !== this.state.tests || !same) {
      this.set({ tests, failures });
      this.annotations.set(this, failures.keys());
      this.slots.set("test", new Set(tests.map((placed) => placed.line)));
    }
    const css = missedCss(
      this.missed,
      resultHolds(state, this.path, state.coverage?.versions[this.path]),
    );

    if (css === this.sheetText || this.sheet === undefined) return;
    this.sheetText = css;
    this.sheet.replaceSync(css);
  }

  private set(change: Partial<DocumentTestsState>): void {
    this.state = { ...this.state, ...change };
    this.listeners.notify();
  }
}
