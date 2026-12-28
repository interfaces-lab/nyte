import type { TestsDeclares, TestsFailure } from "@nyte-ai/sdk/server";
import { adoptSheet } from "../editing/pierre-editor.ts";
import { listenerSet } from "../lib/listener-set.ts";
import type { AnnotationLines } from "./annotation-lines.ts";
import type { GutterSlots } from "../editing/gutter-slots.ts";
import { shiftLine } from "./line-shift.ts";
import type { LineChange } from "./line-shift.ts";
import { failuresIn, lineNow, resultHolds } from "./test-runs.ts";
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
 * under the lines they happened on, and the lines no test ran. The lines of the tests follow the
 * owner's edits until the server lists them again. {@linkcode TestRuns} has where the results are.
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

    const stopDrawn = this.runs.drawn(this.path, this);

    this.follow();

    return () => {
      stopDrawn();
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
    this.runs.edited(this.path, this, changes);
    const tests = this.state.tests.flatMap((held) => {
      const line = shiftLine(held.line, changes);

      return line === undefined
        ? []
        : [{ test: held.test, line, end: shiftLine(held.end, changes) ?? line }];
    });

    this.draw(this.runs.get(), tests);
  }

  private follow(): void {
    const state = this.runs.get();
    const file = state.files.get(this.path);
    let { tests } = this.state;

    if (file !== this.file) {
      this.file = file;
      tests = (file?.tests ?? []).map((test) => ({ test, line: test.line, end: test.end }));
    }
    this.draw(state, tests);
  }

  private draw(state: TestRunsState, tests: readonly PlacedTest[]): void {
    const failures = new Map<number, readonly TestsFailure[]>();

    for (const failure of failuresIn(state, this.path)) {
      const line = lineNow(state, failure);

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
      state.missed.get(this.path) ?? [],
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
