import { adoptSheet } from "../editing/pierre-editor.ts";
import { listenerSet } from "../lib/listener-set.ts";
import type { AnnotationLines } from "./annotation-lines.ts";
import type { Breakpoint } from "./breakpoints.ts";
import { knownFrames, underDebugger } from "./debug-program.ts";
import type { BreakpointStatus, Debugger } from "./debugger.ts";
import type { GutterSlots } from "../editing/gutter-slots.ts";
import type { LineChange } from "./line-shift.ts";

/** What the lane of a line shows. */
export interface LaneLine {
  readonly breakpoint?: Breakpoint;
  readonly status?: BreakpointStatus;
  /** The program is stopped here, or in a call this line made. */
  readonly stopped?: "here" | "caller";
}

export interface DocumentDebugState {
  readonly host: HTMLElement | undefined;
  readonly lines: ReadonlyMap<number, LaneLine>;
  /** The line under the pointer, which offers a breakpoint. */
  readonly pointed: number | undefined;
  readonly drawn: ReadonlySet<number>;
  /** The line whose breakpoint is being written. */
  readonly editing: number | undefined;
}

const EMPTY: DocumentDebugState = {
  host: undefined,
  lines: new Map(),
  pointed: undefined,
  drawn: new Set(),
  editing: undefined,
};

const STOPPED = "var(--nyte-focus-color)";

function stoppedCss(lines: ReadonlyMap<number, LaneLine>): string {
  return [...lines]
    .filter(([, { stopped }]) => stopped !== undefined)
    .map(([line, { stopped }]) => {
      const at = `[data-line="${String(line)}"]:not([data-column-number])`;
      const tint = `color-mix(in lab, transparent ${stopped === "here" ? "80%" : "90%"}, ${STOPPED})`;

      return `${at} { background-image: linear-gradient(${tint}, ${tint}); }
@media (forced-colors: active) { ${at} { outline: 1px solid Highlight; outline-offset: -1px; } }`;
    })
    .join("\n");
}

function lineUnder(event: Event): number | undefined {
  for (const node of event.composedPath()) {
    if (!(node instanceof HTMLElement)) continue;
    const line = node.getAttribute("data-column-number");

    if (line !== null) return Number(line);
  }

  return undefined;
}

/**
 * Draws one document's breakpoints and the line the program is stopped at, in the lane its gutter
 * has for them. A file no adapter debugs has no lane.
 */
export class DocumentDebug {
  readonly path: string;

  private readonly debug: Debugger;

  private readonly annotations: AnnotationLines;

  private readonly slots: GutterSlots;

  private readonly textAt: (line: number) => string | undefined;

  private readonly listeners = listenerSet();

  private readonly sheet: CSSStyleSheet | undefined =
    typeof CSSStyleSheet === "function" ? new CSSStyleSheet() : undefined;

  private sheetText = "";

  private state = EMPTY;

  private closeText: (() => void) | undefined;

  constructor(input: {
    readonly path: string;
    readonly debug: Debugger;
    readonly annotations: AnnotationLines;
    readonly slots: GutterSlots;
    readonly textAt: (line: number) => string | undefined;
  }) {
    this.path = input.path;
    this.debug = input.debug;
    this.annotations = input.annotations;
    this.slots = input.slots;
    this.textAt = input.textAt;
  }

  readonly subscribe = (listener: () => void): (() => void) => this.listeners.subscribe(listener);

  readonly get = (): DocumentDebugState => this.state;

  start(): () => void {
    const stops = [
      this.debug.subscribe(() => this.draw()),
      this.slots.subscribe(() => this.placed()),
    ];

    this.draw();

    return () => {
      for (const stop of stops) stop();
      this.closeText?.();
      this.closeText = undefined;
    };
  }

  /** Takes the text of the file, once it is there. */
  ready(text: string): void {
    this.closeText?.();
    this.closeText = this.debug.breakpoints.opened(this.path, this, text);
    this.draw();
  }

  attach(host: HTMLElement): void {
    if (this.sheet !== undefined) adoptSheet(host, this.sheet);
  }

  attached(): void {
    this.annotations.set(this, this.state.editing === undefined ? [] : [this.state.editing]);
  }

  edited(changes: readonly LineChange[]): void {
    if (!this.debug.breakpoints.edited(this.path, this, changes, this.textAt)) return;
    this.debug.edited(this.path, changes);
  }

  pointerMoved(event: Event): void {
    const line = this.served ? lineUnder(event) : undefined;

    if (line === this.state.pointed) return;
    this.set({ pointed: line });
    this.place();
  }

  /** Sets a breakpoint on a line, or clears the one there. False when there are too many. */
  toggle(line: number): boolean {
    const held = this.debug.breakpoints.at(this.path, line);

    if (held === undefined) {
      return this.debug.breakpoints.set({ path: this.path, line, text: this.textAt(line) });
    }
    this.debug.breakpoints.remove(new Set([held.id]));

    return true;
  }

  /** Opens the fields for a line's breakpoint under the line, or closes them. */
  edit(line: number | undefined): void {
    this.set({ editing: line });
    this.attached();
  }

  save(line: number, details: Pick<Breakpoint, "condition" | "hits" | "log">): boolean {
    this.edit(undefined);

    return this.debug.breakpoints.set({ path: this.path, line, text: this.textAt(line) }, details);
  }

  private get served(): boolean {
    return this.debug.adapter(this.path) !== undefined;
  }

  private draw(): void {
    this.slots.lane(this.served);
    const lines = new Map<number, LaneLine>();

    if (this.served) {
      for (const held of this.debug.breakpoints.get().breakpoints) {
        if (held.path !== this.path) continue;
        const status = this.debug.get().statuses.get(held.id);

        lines.set(held.line, { breakpoint: held, ...(status === undefined ? {} : { status }) });
      }
    }
    for (const [line, stopped] of this.stops()) {
      lines.set(line, { ...lines.get(line), stopped });
    }
    const was = this.state.lines;
    const same =
      lines.size === was.size &&
      [...lines].every(([line, held]) => {
        const other = was.get(line);

        return (
          held.breakpoint === other?.breakpoint &&
          held.stopped === other?.stopped &&
          held.status?.state === other?.status?.state &&
          held.status?.line === other?.status?.line &&
          held.status?.why === other?.status?.why
        );
      });

    if (!same) this.set({ lines });
    this.place();
    const css = stoppedCss(this.state.lines);

    if (css === this.sheetText || this.sheet === undefined) return;
    this.sheetText = css;
    this.sheet.replaceSync(css);
  }

  private stops(): ReadonlyMap<number, "here" | "caller"> {
    const found = new Map<number, "here" | "caller">();
    const { now: state } = this.debug.get();

    if (state?.stop === undefined || !underDebugger(state)) return found;
    const { stop, chosen, session } = state;
    const at = (path: string | undefined, line: number | undefined): number | undefined =>
      line === undefined || this.debug.pathHere(session, path) !== this.path
        ? undefined
        : this.debug.lineNow(this.path, line);
    const frame = knownFrames(state).find((held) => held.index === chosen.frame);
    const other = chosen.thread !== stop.thread || frame?.index !== stop.frames[0]?.index;
    const caller = other ? at(frame?.path, frame?.line) : undefined;
    const here = at(stop.path, stop.line);

    if (caller !== undefined) found.set(caller, "caller");
    if (here !== undefined) found.set(here, "here");

    return found;
  }

  private place(): void {
    const { lines, pointed } = this.state;

    this.slots.set(
      "debug",
      new Set([...lines.keys(), ...(pointed === undefined ? [] : [pointed])]),
    );
  }

  private placed(): void {
    const { host } = this.slots;
    const drawn = this.slots.drawn("debug");

    if (host !== this.state.host || drawn !== this.state.drawn) this.set({ host, drawn });
  }

  private set(
    change: Partial<{ [Key in keyof DocumentDebugState]: DocumentDebugState[Key] }>,
  ): void {
    this.state = { ...this.state, ...change };
    this.listeners.notify();
  }
}
