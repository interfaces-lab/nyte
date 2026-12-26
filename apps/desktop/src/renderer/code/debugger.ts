import type { Connection } from "@nyte-ai/sdk/connect";
import type { DebugRow, DebugSession, DebugStop, IdChat, Params } from "@nyte-ai/sdk/server";
import { createContext, use, useSyncExternalStore } from "react";
import { errorMessage } from "../../shared/error-message.ts";
import { unavailableReason } from "../language/engine.ts";
import { listenerSet } from "../lib/listener-set.ts";
import { adapterFor, Breakpoints } from "./breakpoints.ts";
import type { Breakpoint } from "./breakpoints.ts";
import { fileInFolder } from "./chat-dock-state.ts";
import { baseName } from "./format.ts";
import { DebugProgram, underDebugger } from "./debug-program.ts";
import type { DebugProgramState } from "./debug-program.ts";
import { shiftThrough } from "./line-shift.ts";
import type { LineChange } from "./line-shift.ts";
import type { TestRuns, TestRunsState } from "./test-runs.ts";

const IDLE_SECONDS = 120;

const SAVED_MS = 2000;

/** What to debug: a file as a program, the tests of a file, or one of them. */
export interface DebugTarget {
  readonly kind: "program" | "test";
  readonly path: string;
  readonly test?: { readonly name: string; readonly run: string };
}

export interface ShownProgram {
  readonly program: DebugProgram;
  /** What this window started. Undefined for a program opened from the list. */
  readonly target?: DebugTarget;
  /** It ends when this window closes. */
  readonly own: boolean;
  /** The chat whose program it is. */
  readonly chat?: IdChat;
  /** It was a chat's until the chat's run ended. */
  readonly handed?: boolean;
  /** The owner ended it from here. */
  readonly ending: boolean;
  /** The files with unsaved text, which the program does not run. */
  readonly unsaved: readonly string[];
}

/** A launch that has no program: it is on its way, or nothing was started. */
export interface Launching {
  readonly target: DebugTarget;
  readonly phase: "starting" | "failed";
  readonly why?: string;
  /** The adapter that is not installed. */
  readonly missing?: string;
}

export interface DebuggerState {
  readonly adapters?: readonly DebugRow[];
  /** The programs under a debugger in this folder, whoever started them. */
  readonly sessions: readonly DebugSession[];
  readonly titles: ReadonlyMap<IdChat, string>;
  readonly shown?: ShownProgram;
  /** The program that is shown as it is now, but for what it prints. */
  readonly now?: DebugProgramState;
  /** How each breakpoint is in it, by the breakpoint's ID. */
  readonly statuses: ReadonlyMap<string, BreakpointStatus>;
  /** The breakpoints in it that this window didn't set: a chat's, or another window's. */
  readonly others: NonNullable<DebugSession["breakpoints"]>;
  /** The open files whose text is not the one it runs, but for those unsaved as it started. */
  readonly changed: readonly string[];
  readonly launching?: Launching;
  /** What was debugged last, to do again. */
  readonly last?: DebugTarget;
  readonly installing?: string;
  readonly installFailed?: { readonly adapter: string; readonly why: string };
  /** The stops the owner sent to the agent, by the session and the stop's number. */
  readonly sent: ReadonlySet<string>;
}

/** How a breakpoint is in the program that is shown. */
export interface BreakpointStatus {
  /** `set` is one no program has said anything of. */
  readonly state: "set" | "bound" | "moved" | "unbound" | "disabled";
  readonly line?: number;
  readonly why?: string;
}

interface Texts {
  readonly versions: Map<string, string>;
  readonly edits: Map<string, (readonly LineChange[])[]>;
}

interface Sent {
  readonly path: string;
  readonly line: number;
  readonly refused?: string;
}

const NOTHING: DebuggerState = {
  sessions: [],
  titles: new Map(),
  statuses: new Map(),
  others: [],
  changed: [],
  sent: new Set(),
};

interface Documents extends Pick<TestRuns, "subscribe" | "save" | "look"> {
  readonly get: () => Pick<TestRunsState, "documents">;
}

/**
 * The debugger of one window: its breakpoints, the program it started, and the one it shows, which
 * may be a chat's. Nothing is asked of an adapter, and nothing is started, until the owner does.
 */
export class Debugger {
  readonly breakpoints: Breakpoints;

  private readonly connection: Connection;

  private readonly folder: string;

  private readonly documents: Documents;

  private onStop: ((path: string, line: number) => void) | undefined;

  private readonly listeners = listenerSet();

  private state: DebuggerState = NOTHING;

  private own: ShownProgram | undefined;

  private supports = false;

  private stopWatching: AbortController | undefined;

  private launches = 0;

  private stopFollowing: (() => void) | undefined;

  private readonly programSent = new Map<string, Sent>();

  private readonly texts = new Map<DebugProgram, Texts>();

  private known: readonly Breakpoint[] = [];

  constructor(input: {
    readonly connection: Connection;
    readonly folder: string;
    readonly documents: Documents;
    readonly breakpoints?: Breakpoints;
  }) {
    this.connection = input.connection;
    this.folder = input.folder;
    this.documents = input.documents;
    this.breakpoints = input.breakpoints ?? new Breakpoints(input.folder);
  }

  readonly subscribe = (listener: () => void): (() => void) => this.listeners.subscribe(listener);

  readonly get = (): DebuggerState => this.state;

  /** An older server lacks what the editor needs, and the editor then has no debugger. */
  get supported(): boolean {
    if (this.connection.state.get().kind === "open") {
      this.supports = this.connection.supports("debug.sessions");
    }

    return this.supports;
  }

  /**
   * Lists the adapters and follows the programs there are. It starts none, and asks nothing of any.
   * `onStop` gets the place of a stop that something the owner did led to.
   */
  start(onStop: (path: string, line: number) => void): () => void {
    this.onStop = onStop;
    const connect = (): void => {
      if (this.stopWatching !== undefined || !this.supported) return;
      this.stopWatching = new AbortController();
      void this.list(this.stopWatching.signal);
      if (this.state.adapters === undefined) void this.readAdapters();
    };
    const stops = [
      this.connection.state.subscribe(connect),
      this.breakpoints.start(),
      this.breakpoints.subscribe(() => this.sync()),
      this.documents.subscribe(() => this.read()),
    ];
    const leave = (): void => {
      if (this.own !== undefined) void this.own.program.end();
    };

    this.known = this.breakpoints.get().breakpoints;
    connect();
    window.addEventListener("beforeunload", leave);

    return () => {
      window.removeEventListener("beforeunload", leave);
      this.launches += 1;
      leave();
      for (const stop of stops) stop();
      this.stopWatching?.abort();
      this.stopWatching = undefined;
      for (const program of this.texts.keys()) program.leave();
      this.texts.clear();
    };
  }

  adapter(path: string): DebugRow | undefined {
    return adapterFor(this.state.adapters, path);
  }

  /** Runs the target under the debugger, in place of the program this window started before. */
  async launch(target: DebugTarget): Promise<void> {
    this.launches += 1;
    const launch = this.launches;
    const current = (): boolean => launch === this.launches;
    const fail = (why: string, missing?: string): void => {
      if (!current()) return;
      this.publish({
        launching: {
          target,
          phase: "failed",
          why,
          ...(missing === undefined ? {} : { missing }),
        },
      });
    };

    const before = this.own;

    this.own = undefined;
    for (const program of this.texts.keys()) if (program !== before?.program) this.leave(program);
    this.publish({ last: target, launching: { target, phase: "starting" }, shown: undefined });
    try {
      if (before !== undefined) {
        await before.program.end();
        this.leave(before.program);
      }
      let adapter = this.adapter(target.path);

      if (adapter === undefined || adapter.state !== "ready") {
        await this.readAdapters();
        adapter = this.adapter(target.path);
      }
      if (!current()) return;
      if (adapter === undefined) {
        fail(`No debug adapter debugs ${target.path}.`);

        return;
      }
      if (adapter.state !== "ready") {
        fail(adapter.message ?? `${adapter.name} is not installed.`, adapter.name);

        return;
      }
      const why = target.kind === "program" ? await this.missingMain(target.path) : undefined;

      if (why !== undefined) {
        fail(why);

        return;
      }
      await this.placeShut(adapter.name);
      const known = this.breakpoints.get().breakpoints;
      const breakpoints = known.filter(
        (held) => held.disabled !== true && this.adapter(held.path)?.name === adapter.name,
      );
      const needed = [...new Set([target.path, ...breakpoints.map((held) => held.path)])];

      await this.documents.save(needed);
      await this.saved(needed);
      if (!current()) return;
      const shut = await this.documents.look();

      if (!current()) return;
      const texts = [...this.documents.get().documents];
      const stops = this.breakpoints.get().stops[adapter.name];
      const { session, answer } = await this.connection.call("debug.launch", {
        folder: this.folder,
        kind: target.kind,
        path: target.path,
        ...(target.test === undefined ? {} : { run: target.test.run }),
        breakpoints: breakpoints.map(sendable),
        ...(stops === undefined ? {} : { stops }),
        anyway: true,
        wait: 0,
        idle: IDLE_SECONDS,
      });

      if (session === undefined) {
        fail(unavailableReason(answer) ?? "The server started no program.");

        return;
      }
      if (!current()) {
        await this.connection.call("debug.stop", { session: session.id });

        return;
      }
      const program = this.follow(session, texts);

      this.programSent.clear();
      for (const held of breakpoints) {
        this.programSent.set(held.id, {
          path: pathInProgram(session, this.folder, held.path),
          line: held.line,
        });
      }
      this.own = {
        program,
        target,
        own: true,
        ending: false,
        unsaved: [...texts.filter(([, text]) => text.dirty).map(([path]) => path), ...shut],
      };
      program.answered(answer);
      const { shown } = this.state;

      if (shown !== undefined) {
        if (shown.own) void shown.program.end();
        this.leave(shown.program);
      }
      this.show(this.own);
      this.known = known;
      this.sync();
    } catch (cause: unknown) {
      fail(errorMessage(cause));
    }
  }

  again(): Promise<void> {
    const { last } = this.state;

    return last === undefined ? Promise.resolve() : this.launch(last);
  }

  /** Ends the program that is shown. */
  async end(): Promise<void> {
    const { shown, launching } = this.state;

    if (shown === undefined) {
      if (launching?.phase !== "starting") return;
      this.launches += 1;
      this.publish({ launching: undefined });

      return;
    }
    this.replace(shown, { ending: true });
    if (await shown.program.end()) return;
    const now = this.state.shown;

    if (now?.program === shown.program) this.replace(now, { ending: false });
    else if (this.own?.program === shown.program) this.own = { ...this.own, ending: false };
  }

  /** Shows a program from the list, which a chat may have left stopped. */
  open(session: DebugSession): void {
    const { shown } = this.state;

    if (shown?.program.id === session.id) return;
    if (shown !== undefined && !shown.own) this.leave(shown.program);
    if (this.own?.program.id === session.id) {
      this.show(this.own);

      return;
    }
    this.show({
      program: this.follow(session, [...this.documents.get().documents]),
      own: false,
      ending: false,
      unsaved: [],
      ...(session.chat === undefined ? {} : { chat: session.chat }),
    });
  }

  /** Takes a program that ended, or one that is not this window's, off the panel. */
  close(): void {
    const { shown } = this.state;

    if (shown === undefined) {
      this.publish({ launching: undefined });

      return;
    }
    const live = underDebugger(shown.program.get());

    if (shown.own && live) return;
    this.leave(shown.program);
    if (shown.own) this.own = undefined;
    this.stopFollowing?.();
    this.publish({ shown: this.own, launching: undefined });
    if (this.own !== undefined) this.show(this.own);
  }

  /** Runs the program that is shown on to a line. */
  async runTo(path: string, line: number): Promise<void> {
    const program = this.state.shown?.program;

    if (program === undefined) return;
    if (this.changed(path)) {
      program.say(
        `${path} has changed since the program started, so its lines are not the program's`,
      );

      return;
    }
    const { folder } = program.get().session;

    await program.move("continue", {
      path: folder === this.folder ? path : `${this.folder}/${path}`,
      line,
    });
  }

  async install(adapter: string): Promise<void> {
    if (this.state.installing !== undefined) return;
    this.publish({ installing: adapter, installFailed: undefined });
    try {
      const { adapters, answer } = await this.connection.call("debug.install", { adapter });
      const why = unavailableReason(answer);

      this.publish({
        installing: undefined,
        ...(why === undefined
          ? {
              adapters: this.state.adapters?.map(
                (row) => adapters.find((fresh) => fresh.name === row.name) ?? row,
              ),
            }
          : { installFailed: { adapter, why } }),
      });
      if (why === undefined && this.state.launching?.missing === adapter) await this.again();
    } catch (cause: unknown) {
      this.publish({
        installing: undefined,
        installFailed: { adapter, why: errorMessage(cause) },
      });
    }
  }

  /** Chooses the exceptions to stop at, for the program that is shown and this folder's next ones. */
  async stopAt(stops: readonly string[]): Promise<void> {
    const { shown } = this.state;

    if (shown === undefined) return;
    if (shown.own) this.breakpoints.stopAt(shown.program.get().session.adapter, stops);
    await shown.program.readExceptions(stops);
  }

  /** Where a line of the shown program is in the text as it is now. Undefined when it is gone. */
  lineNow(path: string, line: number): number | undefined {
    const { shown } = this.state;
    const edits = shown === undefined ? undefined : this.texts.get(shown.program)?.edits;

    return shiftThrough(line, edits?.get(path));
  }

  /** Says that the text of an open file is not the one a program runs, the shown one's by default. */
  changed(path: string, program = this.state.shown?.program): boolean {
    const text = this.documents.get().documents.get(path);
    const ran = program === undefined ? undefined : this.texts.get(program)?.versions.get(path);

    return (
      program !== undefined &&
      underDebugger(program.get()) &&
      text !== undefined &&
      ran !== undefined &&
      (text.dirty || text.disk !== ran)
    );
  }

  edited(path: string, changes: readonly LineChange[]): void {
    if (this.texts.size === 0) return;
    for (const { edits } of this.texts.values()) {
      edits.set(path, [...(edits.get(path) ?? []), changes]);
    }
    this.publish({});
  }

  /** A path of the shown program as the window names it. Undefined for a file outside its folder. */
  pathHere(session: DebugSession, path: string | undefined): string | undefined {
    if (path === undefined) return undefined;

    return session.folder === this.folder
      ? path.startsWith("/")
        ? undefined
        : path
      : fileInFolder(path, session.folder, this.folder);
  }

  private status(breakpoint: Breakpoint): BreakpointStatus {
    if (breakpoint.disabled === true) return { state: "disabled" };
    const { shown } = this.state;
    const state = this.state.now;

    if (shown?.own !== true || state === undefined || !underDebugger(state)) {
      return { state: "set" };
    }
    const { session } = state;

    if (this.adapter(breakpoint.path)?.name !== session.adapter) return { state: "set" };
    const sent = this.programSent.get(breakpoint.id);

    if (sent === undefined) {
      return {
        state: "unbound",
        why: "the file has changed since the program started, so it is not in the program",
      };
    }
    if (sent.refused !== undefined) return { state: "unbound", why: sent.refused };
    const held = session.breakpoints?.find(
      (row) => row.path === sent.path && row.line === sent.line,
    );

    if (held === undefined || session.status === "starting") return { state: "set" };
    if (!held.bound) {
      return { state: "unbound", why: held.message ?? "the adapter did not bind it" };
    }
    if (held.moved === undefined) return { state: "bound" };

    return { state: "moved", line: this.lineNow(breakpoint.path, held.moved) ?? held.moved };
  }

  /** Clears a breakpoint of the program that is shown and that isn't this window's. */
  async clear(place: { readonly path: string; readonly line: number }): Promise<void> {
    await this.state.shown?.program.breakpoint({ path: place.path, line: place.line }, true);
  }

  private notMine(): DebuggerState["others"] {
    const { shown } = this.state;

    if (shown === undefined || !underDebugger(shown.program.get())) return [];
    if (shown.own && shown.handed !== true) return [];
    const mine = new Set(
      shown.own
        ? [...this.programSent.values()].map(({ path, line }) => `${path}:${String(line)}`)
        : [],
    );

    return (shown.program.get().session.breakpoints ?? []).filter(
      ({ path, line }) => !mine.has(`${path}:${String(line)}`),
    );
  }

  sentStop(key: string): void {
    this.publish({ sent: new Set(this.state.sent).add(key) });
  }

  private saved(paths: readonly string[]): Promise<void> {
    return new Promise((resolve) => {
      const look = (): void => {
        const { documents } = this.documents.get();

        if (paths.some((path) => documents.get(path)?.dirty === true)) return;
        done();
      };
      const done = (): void => {
        clearTimeout(late);
        stop();
        resolve();
      };
      const late = setTimeout(() => done(), SAVED_MS);
      const stop = this.documents.subscribe(look);

      look();
    });
  }

  private follow(
    session: DebugSession,
    texts: readonly (readonly [string, { readonly disk: string }])[],
  ): DebugProgram {
    const program = new DebugProgram({
      connection: this.connection,
      session,
      watches: () => this.breakpoints.get().watches,
      onStop: (stop) => this.stopped(program, stop),
    });

    this.texts.set(program, {
      versions: new Map(texts.map(([path, { disk }]) => [path, disk])),
      edits: new Map(),
    });
    void program.follow();

    return program;
  }

  private leave(program: DebugProgram): void {
    program.leave();
    this.texts.delete(program);
  }

  private stopped(program: DebugProgram, stop: DebugStop): void {
    const { shown } = this.state;

    if (shown?.program !== program) return;
    const path = this.pathHere(program.get().session, stop.path);

    if (path !== undefined && stop.line !== undefined) this.onStop?.(path, stop.line);
  }

  private show(shown: ShownProgram): void {
    this.stopFollowing?.();
    this.stopFollowing = shown.program.subscribe(() => this.followed(shown.program));
    this.publish({ shown, launching: undefined });
  }

  private followed(program: DebugProgram): void {
    const { shown } = this.state;

    if (shown?.program !== program) return;
    const { now } = this.state;
    const { session, stop, lost, away, moving, chosen, frames } = program.get();

    if (shown.chat !== undefined && session.chat === undefined) {
      const { chat: _chat, ...rest } = shown;
      const free = this.own === undefined || !underDebugger(this.own.program.get());
      const next = { ...rest, own: free, handed: true };

      if (free) this.own = next;
      this.publish({ shown: next });
      if (free) this.sendAll(program);

      return;
    }
    if (
      now !== undefined &&
      now.stop === stop &&
      now.lost === lost &&
      now.away === away &&
      now.moving === moving &&
      now.chosen === chosen &&
      now.frames === frames &&
      now.session.status === session.status &&
      now.session.breakpoints === session.breakpoints
    ) {
      return;
    }
    this.publish({});
  }

  private replace(shown: ShownProgram, change: Partial<ShownProgram>): void {
    const next = { ...shown, ...change };

    if (this.own?.program === shown.program) this.own = next;
    this.publish({ shown: next });
  }

  private read(): void {
    if (this.texts.size === 0) return;
    for (const [path, { disk }] of this.documents.get().documents) {
      for (const { versions } of this.texts.values()) {
        if (!versions.has(path)) versions.set(path, disk);
      }
    }
    this.publish({});
  }

  private sync(): void {
    const { breakpoints } = this.breakpoints.get();
    const before = new Map(this.known.map((held) => [held.id, held]));
    const own = this.own;

    this.known = breakpoints;
    this.publish({});
    if (own === undefined || !underDebugger(own.program.get())) return;
    const { adapter } = own.program.get().session;

    for (const held of breakpoints) {
      const was = before.get(held.id);

      before.delete(held.id);
      if (this.adapter(held.path)?.name !== adapter) continue;
      if (
        was?.condition === held.condition &&
        was?.hits === held.hits &&
        was?.log === held.log &&
        was?.disabled === held.disabled &&
        was !== undefined
      ) {
        continue;
      }
      if (held.disabled === true) void this.unsend(own.program, held.id);
      else void this.send(own.program, held);
    }
    for (const gone of before.values()) void this.unsend(own.program, gone.id);
  }

  private sendAll(program: DebugProgram): void {
    const { adapter } = program.get().session;

    this.programSent.clear();
    for (const held of this.breakpoints.get().breakpoints) {
      if (held.disabled === true || this.adapter(held.path)?.name !== adapter) continue;
      void this.send(program, held);
    }
    this.publish({});
  }

  private async placeShut(adapter: string): Promise<void> {
    await Promise.all(
      this.breakpoints
        .shut()
        .filter((path) => this.adapter(path)?.name === adapter)
        .map(async (path) => {
          const text = await this.readText(path);

          if (text !== undefined) this.breakpoints.place(path, text);
        }),
    );
  }

  private async readText(path: string): Promise<string | undefined> {
    try {
      return (await this.connection.call("files.read", { folder: this.folder, path })).text;
    } catch {
      return undefined;
    }
  }

  private async missingMain(path: string): Promise<string | undefined> {
    if (!path.endsWith(".go")) return undefined;
    const name = /^package\s+(\w+)/mu.exec((await this.readText(path)) ?? "")?.[1];

    return name === undefined || name === "main"
      ? undefined
      : `${baseName(path)} is in package ${name}, which is no program. Debug one of its tests, or a file in package main.`;
  }

  private async send(program: DebugProgram, held: Breakpoint): Promise<void> {
    const sent = this.programSent.get(held.id);

    if (sent === undefined && this.changed(held.path, program)) return;
    const { path, line } = sent ?? {
      path: pathInProgram(program.get().session, this.folder, held.path),
      line: held.line,
    };
    const now: Sent = { path, line };

    this.programSent.set(held.id, now);
    const refused = await program.breakpoint({ ...sendable(held), path, line }, false);

    if (refused === undefined || this.programSent.get(held.id) !== now) return;
    this.programSent.set(held.id, { ...now, refused });
    this.publish({});
  }

  private async unsend(program: DebugProgram, id: string): Promise<void> {
    const sent = this.programSent.get(id);

    if (sent === undefined) return;
    this.programSent.delete(id);
    if (sent.refused !== undefined) return;
    await program.breakpoint({ path: sent.path, line: sent.line }, true);
  }

  private async readAdapters(): Promise<void> {
    try {
      const { adapters } = await this.connection.call("debug.adapters", { folder: this.folder });

      this.publish({ adapters });
    } catch {}
  }

  private async list(signal: AbortSignal): Promise<void> {
    try {
      for await (const { sessions } of this.connection.watch("debug.sessions", {}, { signal })) {
        if (signal.aborted) return;
        const here = sessions.filter(
          (session) =>
            `${session.folder}/`.startsWith(`${this.folder}/`) ||
            `${this.folder}/`.startsWith(`${session.folder}/`),
        );

        if (here.length > 0 || this.state.sessions.length > 0) this.publish({ sessions: here });
        for (const { chat } of here) if (chat !== undefined) void this.readTitle(chat);
      }
    } catch {
      this.stopWatching = undefined;
    }
  }

  private async readTitle(chat: IdChat): Promise<void> {
    if (this.state.titles.has(chat)) return;
    try {
      const read = await this.connection.call("chats.read", { chat, brief: true });

      this.publish({ titles: new Map(this.state.titles).set(chat, read.chat.title ?? "") });
    } catch {}
  }

  private publish(change: {
    -readonly [Key in keyof DebuggerState]?: DebuggerState[Key] | undefined;
  }): void {
    this.state = { ...this.state, ...change };
    this.state = { ...this.state, now: this.state.shown?.program.get() };
    this.state = {
      ...this.state,
      statuses: new Map(
        this.breakpoints.get().breakpoints.map((held) => [held.id, this.status(held)]),
      ),
      others: this.notMine(),
      changed: [...this.documents.get().documents.keys()].filter(
        (path) => this.state.shown?.unsaved.includes(path) !== true && this.changed(path),
      ),
    };
    this.listeners.notify();
  }
}

function pathInProgram(session: DebugSession, folder: string, path: string): string {
  if (session.folder === folder) return path;
  const whole = `${folder}/${path}`;

  return whole.startsWith(`${session.folder}/`) ? whole.slice(session.folder.length + 1) : whole;
}

function sendable(held: Breakpoint): NonNullable<Params<"debug.launch">["breakpoints"]>[number] {
  return {
    path: held.path,
    line: held.line,
    ...(held.condition === undefined ? {} : { condition: held.condition }),
    ...(held.hits === undefined ? {} : { hits: held.hits }),
    ...(held.log === undefined ? {} : { log: held.log }),
  };
}

export const DebuggerContext = createContext<Debugger | null>(null);

const NO_DEBUGGER = { subscribe: () => () => undefined, get: () => NOTHING };

/** Null against a server that has no debugger for the editor. */
export function useDebugger(): { readonly debug: Debugger | null; readonly state: DebuggerState } {
  const debug = use(DebuggerContext);
  const held = debug ?? NO_DEBUGGER;
  const state = useSyncExternalStore(held.subscribe, held.get);

  return { debug, state };
}
