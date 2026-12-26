import type { Connection } from "@nyte-ai/sdk/connect";
import { ServerError } from "@nyte-ai/sdk/server";
import type {
  CodeAnswer,
  DebugExceptions,
  DebugFrame,
  DebugSession,
  DebugStop,
  DebugThread,
  DebugValue,
  DebugVariable,
  Events,
} from "@nyte-ai/sdk/server";
import { errorMessage } from "../../shared/error-message.ts";
import { unavailableReason, uncheckedNote } from "../language/engine.ts";
import { listenerSet } from "../lib/listener-set.ts";

const HOLD_MS = 400;

const EVALUATED = 16;

const PRINTED_KEPT = 256 * 1024;

const LINES_KEPT = 2000;

const CUT_BY_DLV = /\.\.\.\+\d+ more"?$/u;

const WHOLE_BYTES = 16_384;

function bytesIn(text: string): number {
  return new TextEncoder().encode(text).length;
}

function earlierLine(bytes: number): DebugLine {
  return {
    kind: "cut",
    text: `${String(bytes)} bytes before this are no longer kept.`,
    earlier: true,
  };
}

export type DebugMove = "continue" | "next" | "step_in" | "step_out";

/** One thing in the output: what the program printed, a logpoint's hit, or an expression's value. */
export type DebugLine =
  | { readonly kind: "printed"; readonly text: string }
  | { readonly kind: "hit"; readonly path: string; readonly line: number; readonly text: string }
  | { readonly kind: "value"; readonly value: DebugValue }
  | { readonly kind: "cut"; readonly text: string; readonly earlier?: boolean };

export type Inside =
  | { readonly kind: "loading" }
  | { readonly kind: "listed"; readonly variables: readonly DebugVariable[]; readonly cut: number }
  | { readonly kind: "failed"; readonly why: string };

/** The frame whose variables are shown. */
export interface FrameChoice {
  readonly thread: number | undefined;
  readonly frame: number | undefined;
}

export interface DebugProgramState {
  readonly session: DebugSession;
  /** The stop the panel shows: the one the program is at, or the one it has just left. */
  readonly stop: DebugStop | undefined;
  /** A call that moves the program is on its way, or the program has not stopped again since. */
  readonly moving: boolean;
  /** The server is away: what is shown is as it was. */
  readonly away: boolean;
  /** Why nothing more can be known of the program, when its server forgot it. */
  readonly lost?: string;
  /** Why the last thing asked of the program was not done. */
  readonly refused?: string;
  readonly runningTo?: { readonly path: string; readonly line: number };
  readonly lines: readonly DebugLine[];
  readonly chosen: FrameChoice;
  /** All of the chosen thread's frames, once they were asked for. */
  readonly frames?: readonly DebugFrame[];
  readonly framesMore: number;
  readonly threads?: readonly DebugThread[];
  readonly threadsMore: number;
  readonly threadsOpen: boolean;
  /** The chosen frame's variables. */
  readonly variables: Inside;
  readonly watched: ReadonlyMap<string, DebugValue>;
  readonly insides: ReadonlyMap<number, Inside>;
  /** The variables that are open, by the names that lead to each. */
  readonly expanded: ReadonlySet<string>;
  readonly exceptions?: readonly DebugExceptions[];
  /** It stopped at least once. */
  readonly stopped: boolean;
}

export const VARIABLES = "variables";

export const WATCHED = "watched";

/** What names a variable among those it is listed with, whose names may repeat. */
export function variableKey(
  parent: string,
  variables: readonly DebugVariable[],
  index: number,
): string {
  const name = variables[index]?.name ?? "";
  const before = variables.slice(0, index).filter((held) => held.name === name).length;

  return `${parent}\0${name}${before === 0 ? "" : `\0${String(before)}`}`;
}

/** The program is there to be moved, asked or ended. */
export function underDebugger(state: DebugProgramState): boolean {
  return state.session.status !== "ended" && state.lost === undefined;
}

export function takesQuestions(state: DebugProgramState): boolean {
  return state.session.status === "stopped" && underDebugger(state) && !state.away && !state.moving;
}

/** The frames there are of the chosen thread: all of them once they were asked for, or the first. */
export function knownFrames({
  frames,
  stop,
  chosen,
  threads,
}: DebugProgramState): readonly DebugFrame[] {
  if (frames !== undefined) return frames;
  if (chosen.thread === undefined || chosen.thread === stop?.thread) return stop?.frames ?? [];

  return threads?.find((row) => row.id === chosen.thread)?.frames ?? [];
}

const STILL: Pick<DebugProgramState, "chosen" | "framesMore" | "threadsMore" | "variables"> = {
  chosen: { thread: undefined, frame: undefined },
  framesMore: 0,
  threadsMore: 0,
  variables: { kind: "listed", variables: [], cut: 0 },
};

/** Follows one program under the debugger, and does to it what the owner asks. */
export class DebugProgram {
  readonly id: string;

  private readonly connection: Connection;

  private readonly watches: () => readonly string[];

  private readonly onStop: (stop: DebugStop) => void;

  private readonly listeners = listenerSet();

  private readonly following = new AbortController();

  private state: DebugProgramState;

  private next = 0;

  private gone = 0;

  private whole = true;

  private holding: ReturnType<typeof setTimeout> | undefined;

  private reveals: boolean;

  constructor(input: {
    readonly connection: Connection;
    readonly session: DebugSession;
    readonly watches: () => readonly string[];
    readonly onStop: (stop: DebugStop) => void;
  }) {
    this.connection = input.connection;
    this.watches = input.watches;
    this.onStop = input.onStop;
    this.id = input.session.id;
    this.reveals = true;
    this.state = {
      session: input.session,
      stop: undefined,
      moving: false,
      away: false,
      lines: [],
      ...STILL,
      threadsOpen: false,
      watched: new Map(),
      insides: new Map(),
      expanded: new Set(),
      stopped: false,
    };
  }

  readonly subscribe = (listener: () => void): (() => void) => this.listeners.subscribe(listener);

  readonly get = (): DebugProgramState => this.state;

  /** Follows the program until it ends, over breaks of the connection. */
  async follow(): Promise<void> {
    const { signal } = this.following;
    const stopListening = this.connection.state.subscribe(() => {
      const away = this.connection.state.get().kind !== "open";

      if (away) this.whole = true;
      if (away !== this.state.away && underDebugger(this.state)) this.publish({ away });
    });

    try {
      for await (const event of this.connection.watch(
        "debug.watch",
        { session: this.id, printed: 0, keep: true },
        { signal },
      )) {
        if (signal.aborted) return;
        this.take(event);
      }
    } catch (cause: unknown) {
      if (signal.aborted || !underDebugger(this.state)) return;
      this.publish({
        away: false,
        moving: false,
        lost:
          cause instanceof ServerError && cause.code === "not_found"
            ? "The Nyte server it ran under has stopped, and the program with it."
            : errorMessage(cause),
      });
    } finally {
      stopListening();
      clearTimeout(this.holding);
    }
  }

  /** Stops following the program. It goes on as it is. */
  leave(): void {
    this.following.abort();
    clearTimeout(this.holding);
    this.listeners.notify();
  }

  /** Ends the program. False when it could not be. */
  async end(): Promise<boolean> {
    if (!underDebugger(this.state)) return true;
    try {
      await this.connection.call("debug.stop", { session: this.id });

      return true;
    } catch (cause: unknown) {
      this.refuse(cause);

      return !underDebugger(this.state);
    }
  }

  move(move: DebugMove, to?: { readonly path: string; readonly line: number }): Promise<void> {
    const { stop, chosen } = this.state;

    if (stop === undefined || !takesQuestions(this.state)) return Promise.resolve();
    const params = {
      session: this.id,
      wait: 0,
      ...(stop.number === undefined ? {} : { stop: stop.number }),
      ...(chosen.thread === undefined || chosen.thread === stop.thread
        ? {}
        : { thread: chosen.thread }),
      ...(to === undefined ? {} : { to }),
    };

    this.reveals = true;
    this.publish({ moving: true, refused: undefined, runningTo: to });

    return this.ask(async () => {
      const { answer } = await this.connection.call(`debug.${move}`, params);

      return unavailableReason(answer);
    });
  }

  /** Settles once the variables of the chosen frame are there, or can't be. */
  async listed(): Promise<void> {
    while (
      this.state.variables.kind === "loading" &&
      underDebugger(this.state) &&
      !this.following.signal.aborted
    ) {
      await new Promise<void>((resolve) => {
        const stop = this.subscribe(() => {
          stop();
          resolve();
        });
      });
    }
  }

  /** Says why something was not done. */
  say(why: string): void {
    this.publish({ refused: why });
  }

  pause(): Promise<void> {
    this.reveals = true;

    return this.ask(async () => {
      await this.connection.call("debug.pause", { session: this.id, wait: 0 });

      return undefined;
    });
  }

  /** Shows a frame, of the thread at the stop unless another is named. */
  async choose(choice: FrameChoice): Promise<void> {
    const { stop, chosen, threads } = this.state;

    if (stop === undefined) return;
    const thread = choice.thread ?? stop.thread;
    const other = thread !== (chosen.thread ?? stop.thread);
    const held = threads?.find((row) => row.id === thread);
    const frame = choice.frame ?? held?.frames?.[0]?.index ?? stop.frames[0]?.index;

    this.publish({
      chosen: { thread, frame },
      variables: { kind: "loading" },
      watched: new Map(),
      ...(other ? { frames: undefined, framesMore: held?.more ?? 0 } : {}),
    });
    await Promise.all([this.readVariables(), this.readWatched()]);
  }

  /** Lists the rest of the chosen thread's frames. */
  async readFrames(): Promise<void> {
    const at = this.where();

    if (at === undefined) return;
    try {
      const { frames, more } = await this.connection.call("debug.stack", at.thread);

      if (this.holds(at)) this.publish({ frames, framesMore: more ?? 0 });
    } catch (cause: unknown) {
      if (this.holds(at)) this.refuse(cause);
    }
  }

  openThreads(open: boolean): void {
    this.publish({ threadsOpen: open });
    if (open && this.state.threads === undefined) void this.readThreads();
  }

  /** Lists all the variables of the chosen frame, where the stop had the first ones. */
  async readVariables(): Promise<void> {
    const at = this.where();

    if (at === undefined) return;
    const variables = await this.inside(at.frame);

    if (!this.holds(at)) return;
    this.publish({ variables });
    this.refill();
  }

  /** Opens or closes a variable. What is inside one is asked for when it is opened. */
  expand(key: string, open: boolean): void {
    const expanded = new Set(this.state.expanded);

    if (open) expanded.add(key);
    else expanded.delete(key);
    this.publish({ expanded });
    if (open) this.refill();
  }

  /** Evaluates the watch expressions in the chosen frame. Each runs code in the program. */
  async readWatched(): Promise<void> {
    const at = this.where();
    const expressions = this.watches();

    if (at === undefined || expressions.length === 0) {
      if (this.state.watched.size > 0) this.publish({ watched: new Map() });

      return;
    }
    const watched = new Map<string, DebugValue>();

    try {
      for (let from = 0; from < expressions.length; from += EVALUATED) {
        const { values } = await this.connection.call("debug.evaluate", {
          ...at.frame,
          expressions: expressions.slice(from, from + EVALUATED),
        });

        for (const value of values ?? []) watched.set(value.expression, value);
      }
    } catch (cause: unknown) {
      for (const expression of expressions) {
        if (!watched.has(expression)) {
          watched.set(expression, { expression, error: errorMessage(cause) });
        }
      }
    }
    if (!this.holds(at)) return;
    this.publish({ watched });
    this.refill();
  }

  /** Evaluates one expression in the chosen frame, and puts its value in the output. */
  async evaluate(expression: string): Promise<void> {
    const at = this.where();

    if (at === undefined) return;
    let value: DebugValue;

    try {
      const { values } = await this.connection.call("debug.evaluate", {
        ...at.frame,
        expressions: [expression],
      });

      value = values?.[0] ?? { expression, error: "The adapter answered with no value." };
    } catch (cause: unknown) {
      value = { expression, error: errorMessage(cause) };
    }
    this.append([{ kind: "value", value }]);
    if (!this.holds(at)) return;
    this.publish({ insides: new Map() });
    await Promise.all([this.readVariables(), this.readWatched()]);
  }

  /** All of a variable's value. Undefined when it is too long to have, or can't be read. */
  async wholeValue({
    name,
    ref,
  }: {
    readonly name: string;
    readonly ref: number | undefined;
  }): Promise<string | undefined> {
    const at = this.where();

    if (at === undefined) return undefined;
    try {
      const { variables } = await this.connection.call("debug.variables", {
        ...at.frame,
        ...(ref === undefined ? {} : { ref }),
        length: WHOLE_BYTES,
      });
      const found = variables.find((variable) => variable.name === name);

      return found?.cut !== undefined || CUT_BY_DLV.test(found?.value ?? "")
        ? undefined
        : found?.value;
    } catch {
      return undefined;
    }
  }

  /** Gives a variable another value. Answers with why not. */
  async assign(input: {
    readonly name: string;
    readonly value: string;
    readonly ref: number | undefined;
  }): Promise<string | undefined> {
    const at = this.where();

    if (at === undefined) return "The program is not stopped.";
    try {
      const { answer } = await this.connection.call("debug.set", {
        ...at.frame,
        name: input.name,
        value: input.value,
        ...(input.ref === undefined ? {} : { ref: input.ref }),
      });
      const why = unavailableReason(answer);

      if (why !== undefined) return why;
    } catch (cause: unknown) {
      return errorMessage(cause);
    }
    if (this.holds(at)) {
      this.publish({ insides: new Map() });
      await Promise.all([this.readVariables(), this.readWatched()]);
    }

    return undefined;
  }

  /** Lists the exceptions the adapter can stop the program at, or has it stop at others. */
  async readExceptions(stops?: readonly string[]): Promise<void> {
    if (!underDebugger(this.state) || this.state.session.status === "starting") return;
    await this.ask(async () => {
      const { exceptions, answer } = await this.connection.call("debug.exceptions", {
        session: this.id,
        ...(stops === undefined ? {} : { stops: [...stops] }),
      });

      this.publish({ exceptions });

      return unavailableReason(answer);
    });
  }

  /** Sets or removes a breakpoint in the program. Answers with why it was not set. */
  async breakpoint(
    place: {
      readonly path: string;
      readonly line: number;
      readonly condition?: string;
      readonly hits?: number;
      readonly log?: string;
    },
    remove: boolean,
  ): Promise<string | undefined> {
    try {
      const { session, answer } = await this.connection.call("debug.breakpoint", {
        session: this.id,
        ...place,
        ...(remove ? { remove: true } : {}),
      });

      if (session?.breakpoints !== undefined && underDebugger(this.state)) {
        this.publish({
          session: { ...this.state.session, breakpoints: session.breakpoints },
        });
      }

      return unavailableReason(answer);
    } catch (cause: unknown) {
      return remove ? undefined : errorMessage(cause);
    }
  }

  /** Takes what a launch answered beside the session. */
  answered(answer: CodeAnswer): void {
    if (answer.declared !== undefined) this.say(answer.declared);
  }

  private take(event: Events<"debug.watch">): void {
    const back = this.whole;

    this.print(event);
    const { stop, status } = event;
    const was = this.state;

    if (status === "stopped" && stop !== undefined) {
      const same = was.stop?.number === stop.number && was.session.status === "stopped";

      clearTimeout(this.holding);
      if (same) {
        this.publish({ session: event, stop, away: false });
        if (back) this.readLost();
        if (!this.showsPlace()) return;
        if (was.variables.kind !== "listed") this.show(stop);
        else if (JSON.stringify(was.stop?.locals) !== JSON.stringify(stop.locals)) {
          if (was.variables.variables.length > stop.locals.length) void this.readVariables();
          else this.show(stop);
        }

        return;
      }
      this.publish({
        session: event,
        stop,
        moving: false,
        away: false,
        stopped: true,
        refused: undefined,
        runningTo: undefined,
        ...STILL,
        chosen: { thread: stop.thread, frame: stop.frames[0]?.index },
        frames: undefined,
        threads: undefined,
        framesMore: stop.more ?? 0,
        insides: new Map(),
        watched: new Map(),
      });
      this.show(stop);
      void this.readWatched();
      if (was.threadsOpen) void this.readThreads();
      if (this.reveals) this.onStop(stop);
      this.reveals = false;

      return;
    }
    const held = status === "running" ? was.stop : undefined;

    this.publish({ session: event, away: false, stop: held, moving: held !== undefined });
    if (held !== undefined && was.session.status === "stopped") {
      clearTimeout(this.holding);
      this.holding = setTimeout(() => {
        if (this.state.session.status === "running") {
          this.publish({ stop: undefined, moving: false, frames: undefined, threads: undefined });
        }
      }, HOLD_MS);
    }
    if (status === "ended") clearTimeout(this.holding);
  }

  private readLost(): void {
    const { variables, insides } = this.state;

    this.publish({
      insides: new Map([...insides].filter(([, inside]) => inside.kind !== "loading")),
    });
    if (variables.kind !== "loading") this.refill();
    else if (!this.showsPlace()) void this.readVariables();
  }

  private showsPlace(): boolean {
    const { chosen, stop } = this.state;

    return chosen.thread === stop?.thread && chosen.frame === stop?.frames[0]?.index;
  }

  private show(stop: DebugStop): void {
    this.publish({
      variables: { kind: "listed", variables: stop.locals, cut: stop.locals_cut ?? 0 },
    });
    this.refill();
  }

  private print(event: Events<"debug.watch">): void {
    const { printed } = event;
    const hits = (event.logged ?? []).map((hit) => ({
      kind: "hit" as const,
      path: hit.path,
      line: hit.line,
      text: hit.text,
    }));
    const lines: DebugLine[] = [];

    if (this.whole) {
      this.whole = false;
      this.publish({ lines: this.state.lines.filter((line) => line.kind === "value") });
      this.next = 0;
      this.gone = 0;
    }
    if (printed !== undefined) {
      if (printed.from > this.next) {
        this.gone = printed.from;
        this.publish({
          lines: this.state.lines.filter(
            (line) => line.kind !== "printed" && (line.kind !== "cut" || line.earlier !== true),
          ),
        });
        lines.push(earlierLine(this.gone));
      }
      this.next = printed.next;
      if (printed.text !== "") lines.push({ kind: "printed", text: printed.text });
    }
    if (event.logged_cut !== undefined && event.logged_cut > 0) {
      lines.push({ kind: "cut", text: `${String(event.logged_cut)} logpoint hits not kept.` });
    }
    if (event.status === "ended" && event.output !== undefined) {
      lines.push({ kind: "printed", text: event.output });
    }
    lines.push(...hits);
    if (lines.length > 0) this.append(lines);
  }

  private append(added: readonly DebugLine[]): void {
    const lines = [...this.state.lines];

    for (const line of added) {
      const last = lines.at(-1);

      if (line.kind === "printed" && last?.kind === "printed") {
        lines[lines.length - 1] = {
          kind: "printed",
          text: `${last.text}${line.text}`,
        };
      } else lines.push(line);
    }
    this.publish({ lines: this.trimmed(lines).slice(-LINES_KEPT) });
  }

  private trimmed(lines: readonly DebugLine[]): readonly DebugLine[] {
    let over = -PRINTED_KEPT;

    for (const line of lines) if (line.kind === "printed") over += line.text.length;
    if (over <= 0) return lines;
    const kept: DebugLine[] = [];
    let said = false;

    for (const line of lines) {
      if (line.kind === "cut" && line.earlier === true) continue;
      if (line.kind !== "printed" || said) {
        kept.push(line);
        continue;
      }
      this.gone += bytesIn(line.text.slice(0, over));
      if (line.text.length > over) {
        kept.push(earlierLine(this.gone), { kind: "printed", text: line.text.slice(over) });
        said = true;
      }
      over -= Math.min(over, line.text.length);
    }

    return kept;
  }

  private async readThreads(): Promise<void> {
    const at = this.where();

    if (at === undefined) return;
    try {
      const { threads, more, answer } = await this.connection.call("debug.threads", at.stop);

      if (!this.holds(at)) return;
      const partial = uncheckedNote(answer);

      this.publish({
        threads,
        threadsMore: more ?? 0,
        ...(partial === undefined ? {} : { refused: partial }),
      });
    } catch (cause: unknown) {
      if (this.holds(at)) this.refuse(cause);
    }
  }

  private refill(): void {
    const { variables, watched } = this.state;
    const at = this.where();

    if (at === undefined) return;
    if (variables.kind === "listed") this.fill(at, VARIABLES, variables.variables);
    this.fill(
      at,
      WATCHED,
      [...watched.values()].map((held) => ({
        name: held.expression,
        value: held.value ?? "",
        ...(held.ref === undefined ? {} : { ref: held.ref }),
      })),
    );
  }

  private fill(at: Where, parent: string, variables: readonly DebugVariable[]): void {
    for (const [index, { ref }] of variables.entries()) {
      const key = variableKey(parent, variables, index);

      if (ref === undefined || !this.state.expanded.has(key)) continue;
      const held = this.state.insides.get(ref);

      if (held?.kind === "listed") this.fill(at, key, held.variables);
      if (held !== undefined) continue;
      this.publish({ insides: new Map(this.state.insides).set(ref, { kind: "loading" }) });
      void this.inside({ ...at.frame, ref }).then((inside) => {
        if (!this.holds(at)) return;
        this.publish({ insides: new Map(this.state.insides).set(ref, inside) });
        if (inside.kind === "listed") this.fill(at, key, inside.variables);
      });
    }
  }

  private async inside(asked: Where["frame"] & { readonly ref?: number }): Promise<Inside> {
    try {
      const { variables, cut, answer } = await this.connection.call("debug.variables", asked);
      const why = unavailableReason(answer);

      return why === undefined
        ? { kind: "listed", variables, cut: cut ?? 0 }
        : { kind: "failed", why };
    } catch (cause: unknown) {
      return { kind: "failed", why: errorMessage(cause) };
    }
  }

  private where(): Where | undefined {
    const { stop, chosen } = this.state;

    if (stop === undefined || !takesQuestions(this.state)) return undefined;
    const at = {
      session: this.id,
      ...(stop.number === undefined ? {} : { stop: stop.number }),
    };
    const thread = {
      ...at,
      ...(chosen.thread === undefined ? {} : { thread: chosen.thread }),
    };

    return {
      stop: at,
      thread,
      frame: { ...thread, ...(chosen.frame === undefined ? {} : { frame: chosen.frame }) },
      chosen,
    };
  }

  private holds(at: Where): boolean {
    const { stop, chosen } = this.state;

    return stop?.number === at.stop.stop && chosen === at.chosen && takesQuestions(this.state);
  }

  private async ask(what: () => Promise<string | undefined>): Promise<void> {
    try {
      const why = await what();

      if (why !== undefined) this.publish({ refused: why, moving: false, runningTo: undefined });
    } catch (cause: unknown) {
      this.refuse(cause);
    }
  }

  private refuse(cause: unknown): void {
    if (!underDebugger(this.state)) return;
    this.publish({ refused: errorMessage(cause), moving: false, runningTo: undefined });
  }

  private publish(change: {
    -readonly [Key in keyof DebugProgramState]?: DebugProgramState[Key] | undefined;
  }): void {
    this.state = { ...this.state, ...change };
    this.listeners.notify();
  }
}

interface Where {
  readonly stop: { readonly session: string; readonly stop?: number };
  readonly thread: { readonly session: string; readonly stop?: number; readonly thread?: number };
  readonly frame: {
    readonly session: string;
    readonly stop?: number;
    readonly thread?: number;
    readonly frame?: number;
  };
  readonly chosen: FrameChoice;
}
