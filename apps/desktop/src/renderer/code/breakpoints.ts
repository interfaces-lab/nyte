import type { DebugRow } from "@nyte-ai/sdk/server";
import { Type } from "typebox";
import type { Static } from "typebox";
import { listenerSet } from "../lib/listener-set.ts";
import { persisted } from "../lib/persisted.ts";
import type { Persisted } from "../lib/persisted.ts";
import { baseName } from "./format.ts";
import { shiftLine } from "./line-shift.ts";
import type { LineChange } from "./line-shift.ts";

const KEPT_FOLDERS = 40;

/** As many as one launch takes. */
export const MOST_BREAKPOINTS = 500;

const TEXT_KEPT = 200;

const KeptBreakpoint = Type.Object({
  id: Type.String(),
  path: Type.String(),
  line: Type.Number(),
  condition: Type.Optional(Type.String()),
  hits: Type.Optional(Type.Number()),
  log: Type.Optional(Type.String()),
  disabled: Type.Optional(Type.Boolean()),
  text: Type.Optional(Type.String()),
});

const KeptFolder = Type.Object({
  breakpoints: Type.Array(KeptBreakpoint),
  watches: Type.Array(Type.String()),
  stops: Type.Record(Type.String(), Type.Array(Type.String())),
  at: Type.Number(),
});

const Kept = Type.Record(Type.String(), KeptFolder);

export type Breakpoint = Readonly<Static<typeof KeptBreakpoint>>;

export type BreakpointDetails = Pick<Breakpoint, "condition" | "hits" | "log">;

export type KeptDebug = Static<typeof Kept>;

type KeptState = Omit<Static<typeof KeptFolder>, "at">;

const NO_FOLDERS: KeptDebug = {};

export const debugMemory = persisted("nyte.code.debug.v1", Kept, NO_FOLDERS);

const NONE: KeptState = { breakpoints: [], watches: [], stops: {} };

function matches(glob: string, name: string): boolean {
  const pattern = glob
    .replaceAll(/[.+^${}()|[\]\\]/gu, String.raw`\$&`)
    .replaceAll("*", "[^/]*")
    .replaceAll("?", "[^/]");

  return new RegExp(`^${pattern}$`, "u").test(name);
}

/** The adapter that debugs a file, by the names the server says each debugs. */
export function adapterFor(
  adapters: readonly DebugRow[] | undefined,
  path: string,
): DebugRow | undefined {
  const name = baseName(path);

  return adapters?.find((row) => row.files?.some((glob) => matches(glob, name)) === true);
}

/** Says what a breakpoint does beyond stopping, in a few words. Empty for one that only stops. */
export function breakpointDetail({ condition, hits, log }: BreakpointDetails): string {
  return [
    condition === undefined ? undefined : `when ${condition}`,
    hits === undefined ? undefined : `at hit ${String(hits)}`,
    log === undefined ? undefined : `logs ${log}`,
  ]
    .filter((part) => part !== undefined)
    .join(", ");
}

/** Where a line's text is in a file that changed, nearest to where the line was. */
export function findLine(
  lines: readonly string[],
  line: number,
  text: string | undefined,
): number | undefined {
  if (text === undefined || text === "" || lines[line - 1]?.trim().slice(0, TEXT_KEPT) === text) {
    return undefined;
  }
  let found: number | undefined;

  for (const [index, held] of lines.entries()) {
    if (held.trim().slice(0, TEXT_KEPT) !== text) continue;
    if (found === undefined || Math.abs(index + 1 - line) < Math.abs(found - line)) {
      found = index + 1;
    }
  }

  return found;
}

/**
 * The breakpoints, the watch expressions and the exceptions to stop at of one folder, kept across
 * restarts of the window. Another window on the folder may change them too. Each window moves the
 * lines of the files it has open by the edits it sees, so another's lines are taken only for the
 * other files.
 */
export class Breakpoints {
  private readonly folder: string;

  private readonly store: Persisted<KeptDebug>;

  private readonly listeners = listenerSet();

  private readonly open = new Map<string, readonly object[]>();

  private state: KeptState;

  private writing = false;

  constructor(folder: string, store: Persisted<KeptDebug> = debugMemory) {
    this.folder = folder;
    this.store = store;
    this.state = this.kept();
  }

  readonly subscribe = (listener: () => void): (() => void) => this.listeners.subscribe(listener);

  readonly get = (): KeptState => this.state;

  start(): () => void {
    return this.store.subscribe(() => {
      if (this.writing) return;
      const theirs = this.kept();
      const mine = new Map(this.state.breakpoints.map((held) => [held.id, held]));

      this.state = {
        ...theirs,
        breakpoints: theirs.breakpoints.map((held) => {
          const own = this.open.has(held.path) ? mine.get(held.id) : undefined;

          return own === undefined ? held : { ...held, line: own.line, text: own.text };
        }),
      };
      this.listeners.notify();
    });
  }

  at(path: string, line: number): Breakpoint | undefined {
    return this.state.breakpoints.find((held) => held.path === path && held.line === line);
  }

  /** Sets a breakpoint, or changes what the one at its line does. False when there are as many as a launch takes. */
  set(
    place: { readonly path: string; readonly line: number; readonly text?: string | undefined },
    details: BreakpointDetails = {},
  ): boolean {
    const { path, line } = place;
    const was = this.at(path, line);

    if (was === undefined && this.state.breakpoints.length >= MOST_BREAKPOINTS) return false;
    const text = place.text?.trim().slice(0, TEXT_KEPT) ?? was?.text;
    const next: Breakpoint = {
      id: was?.id ?? crypto.randomUUID(),
      path,
      line,
      ...details,
      ...(was?.disabled === true ? { disabled: true } : {}),
      ...(text === undefined ? {} : { text }),
    };

    this.put([...this.state.breakpoints.filter((held) => held !== was), next]);

    return true;
  }

  enable(ids: ReadonlySet<string>, enabled: boolean): void {
    this.put(
      this.state.breakpoints.map((held) => {
        if (!ids.has(held.id)) return held;
        const { disabled: _was, ...rest } = held;

        return enabled ? rest : { ...rest, disabled: true };
      }),
    );
  }

  remove(ids: ReadonlySet<string>): void {
    this.put(this.state.breakpoints.filter((held) => !ids.has(held.id)));
  }

  /** Takes the breakpoints of a file, or of a folder's files, to its new name. A folder may end in a slash. */
  renamed(from: string, to: string): void {
    const was = from.replace(/\/$/u, "");
    const now = to.replace(/\/$/u, "");

    this.put(
      this.state.breakpoints.map((held) =>
        held.path === was || held.path.startsWith(`${was}/`)
          ? { ...held, path: now + held.path.slice(was.length) }
          : held,
      ),
    );
  }

  watch(expression: string): void {
    if (this.state.watches.includes(expression)) return;
    this.write({ ...this.state, watches: [...this.state.watches, expression] });
  }

  unwatch(expression: string): void {
    this.write({
      ...this.state,
      watches: this.state.watches.filter((held) => held !== expression),
    });
  }

  stopAt(adapter: string, stops: readonly string[]): void {
    this.write({ ...this.state, stops: { ...this.state.stops, [adapter]: [...stops] } });
  }

  /**
   * Notes a file that is open, whose text says where each breakpoint in it is. A file may be open
   * in several panes, and each sees every edit: the first moves the lines.
   */
  opened(path: string, view: object, text: string): () => void {
    this.open.set(path, [...(this.open.get(path) ?? []), view]);
    const lines = text.split("\n");

    this.move(path, (held) => findLine(lines, held.line, held.text) ?? held.line);

    return () => {
      const others = (this.open.get(path) ?? []).filter((held) => held !== view);

      if (others.length > 0) this.open.set(path, others);
      else this.open.delete(path);
    };
  }

  /** The files with a breakpoint that is on and that this window has not open. */
  shut(): readonly string[] {
    return [
      ...new Set(
        this.state.breakpoints
          .filter(({ path, disabled }) => disabled !== true && !this.open.has(path))
          .map(({ path }) => path),
      ),
    ];
  }

  /** Puts the breakpoints of a file that isn't open where its text has them now. */
  place(path: string, text: string): void {
    if (this.open.has(path)) return;
    const lines = text.split("\n");

    this.move(path, (held) => findLine(lines, held.line, held.text) ?? held.line);
  }

  /** Moves the breakpoints of a file with an edit. One whose line the edit took away is removed. */
  edited(
    path: string,
    view: object,
    changes: readonly LineChange[],
    textAt: (line: number) => string | undefined,
  ): boolean {
    if (this.open.get(path)?.[0] !== view) return false;
    this.move(path, (held) => shiftLine(held.line, changes), textAt);

    return true;
  }

  private move(
    path: string,
    to: (held: Breakpoint) => number | undefined,
    textAt?: (line: number) => string | undefined,
  ): void {
    const taken = new Set<number>();
    const next = this.state.breakpoints.flatMap((held) => {
      if (held.path !== path) return [held];
      const line = to(held);

      if (line === undefined || taken.has(line)) return [];
      taken.add(line);
      const text = textAt?.(line)?.trim().slice(0, TEXT_KEPT) ?? held.text;

      return line === held.line && text === held.text
        ? [held]
        : [{ ...held, line, ...(text === undefined ? {} : { text }) }];
    });

    if (
      next.length !== this.state.breakpoints.length ||
      next.some((held, index) => held !== this.state.breakpoints[index])
    ) {
      this.put(next);
    }
  }

  private put(breakpoints: Breakpoint[]): void {
    this.write({ ...this.state, breakpoints });
  }

  private kept(): KeptState {
    const all = this.store.get();

    return Object.hasOwn(all, this.folder) ? (all[this.folder] ?? NONE) : NONE;
  }

  private write(state: KeptState): void {
    this.state = state;
    const others = Object.entries(this.store.get())
      .filter(([folder]) => folder !== this.folder)
      .toSorted(([, left], [, right]) => right.at - left.at)
      .slice(0, KEPT_FOLDERS - 1);

    this.writing = true;
    this.store.set(Object.fromEntries([[this.folder, { ...state, at: Date.now() }], ...others]));
    this.writing = false;
    this.listeners.notify();
  }
}
