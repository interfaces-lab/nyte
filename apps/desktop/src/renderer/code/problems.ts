import type { Connection } from "@nyte-ai/sdk/connect";
import type { DiagnosticSeverity } from "@nyte-ai/ui/editor/diagnostic";
import { errorMessage } from "../../shared/error-message.ts";
import { unavailableReason, uncheckedNote } from "../language/engine.ts";
import { listenerSet } from "../lib/listener-set.ts";

export interface Problem {
  readonly path: string;
  readonly line: number;
  readonly column: number;
  readonly severity: DiagnosticSeverity;
  readonly message: string;
  readonly source?: string | null;
  readonly code?: string | null;
}

export interface CheckedProblems {
  readonly problems: readonly Problem[];
  /** What the check left unchecked, or why it checked nothing. */
  readonly note: string | undefined;
  /** No file was checked, so an empty list says nothing of the files. */
  readonly nothing?: boolean;
}

export interface ProblemsState {
  /** What the last check answered. Undefined until the first one answers. */
  readonly checked: CheckedProblems | undefined;
  /** The list has waited a second for a check that has not answered. */
  readonly waiting: boolean;
}

const SETTLE_MS = 200;

const SLOW_MS = 1000;

const EMPTY: CheckedProblems = { problems: [], note: undefined };

const IDLE: ProblemsState = { checked: undefined, waiting: false };

function signatures(problems: readonly Problem[]): ReadonlyMap<string, string> {
  const lines = new Map<string, Set<string>>();

  for (const problem of problems) {
    const line = [
      problem.line,
      problem.column,
      problem.severity,
      problem.code ?? "",
      problem.source ?? "",
      problem.message,
    ].join("\0");
    const known = lines.get(problem.path);

    if (known === undefined) lines.set(problem.path, new Set([line]));
    else known.add(line);
  }

  return new Map(
    [...lines].map(([path, found]) => [path, [...found].toSorted().join("\n")] as const),
  );
}

/**
 * What `code.check` finds in the open files, which is what `nyte code check` prints for them, and
 * what a language server that can't be asked, as typescript-language-server, reports by itself:
 * the check names those files as published.
 * The files' language servers report live while the owner types, and that is what marks the
 * text. This list is checked again when what they report for a file is neither what the last
 * check answered for it nor what it was asked against, so a check never follows a report that the
 * check itself caused, as a server that publishes on open does. For the same reason a report does
 * not cancel a check in flight. A check holds a language server while it runs, so one is
 * cancelled when its answer is no longer wanted: when the set of open files changes, and when the
 * panel closes.
 */
export class ProblemsCheck {
  private readonly connection: Connection;

  private readonly folder: string;

  private readonly listeners = listenerSet();

  private state: ProblemsState = IDLE;

  private started = false;

  private slow: ReturnType<typeof setTimeout> | undefined;

  private paths: readonly string[] = [];

  private live: readonly Problem[] = [];

  private asked: { readonly paths: string; readonly live: ReadonlyMap<string, string> } | undefined;

  private answered: ReadonlyMap<string, string> = new Map();

  private last: CheckedProblems | undefined;

  private published: ReadonlySet<string> = new Set();

  private timer: ReturnType<typeof setTimeout> | undefined;

  private running: AbortController | undefined;

  constructor(connection: Connection, folder: string) {
    this.connection = connection;
    this.folder = folder;
  }

  readonly subscribe = (listener: () => void): (() => void) => this.listeners.subscribe(listener);

  readonly get = (): ProblemsState => this.state;

  update(paths: readonly string[], live: readonly Problem[]): void {
    const reported = live !== this.live && this.published.size > 0;

    this.paths = paths;
    this.live = live;
    if (reported && this.last !== undefined) {
      this.publish({ ...this.state, checked: this.listed(this.last) });
    }
    if (this.running !== undefined && this.asked?.paths !== paths.toSorted().join("\n")) {
      this.cancel();
    }
    this.schedule();
  }

  stop(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    clearTimeout(this.slow);
    this.slow = undefined;
    this.cancel();
    this.started = false;
    this.publish({ checked: this.state.checked, waiting: false });
  }

  private cancel(): void {
    this.running?.abort();
    this.running = undefined;
    this.asked = undefined;
  }

  private stale(): boolean {
    const paths = this.paths.toSorted();

    if (this.asked?.paths !== paths.join("\n")) return true;
    const live = signatures(this.live);
    const against = this.asked.live;

    return paths.some((path) => {
      if (this.published.has(path)) return false;
      const now = live.get(path) ?? "";

      return now !== (this.answered.get(path) ?? "") && now !== (against.get(path) ?? "");
    });
  }

  private schedule(): void {
    if (this.running !== undefined || this.timer !== undefined || !this.stale()) return;
    this.timer = setTimeout(
      () => {
        this.timer = undefined;
        void this.check();
      },
      this.started ? SETTLE_MS : 0,
    );
    this.started = true;
  }

  private settle(checked: CheckedProblems): void {
    clearTimeout(this.slow);
    this.slow = undefined;
    this.last = checked;
    this.publish({ checked: this.listed(checked), waiting: false });
  }

  private listed(checked: CheckedProblems): CheckedProblems {
    const reported = this.live.filter(({ path }) => this.published.has(path));

    return reported.length === 0
      ? checked
      : { ...checked, problems: [...checked.problems, ...reported] };
  }

  private async check(): Promise<void> {
    if (!this.stale()) return;
    const paths = this.paths.toSorted();
    const controller = new AbortController();

    this.asked = { paths: paths.join("\n"), live: signatures(this.live) };
    this.running = controller;
    if (paths.length > 0 && !this.state.waiting) {
      this.slow ??= setTimeout(() => {
        this.slow = undefined;
        this.publish({ checked: this.state.checked, waiting: true });
      }, SLOW_MS);
    }
    try {
      const next =
        paths.length === 0
          ? { checked: EMPTY, published: [] }
          : await this.ask(paths, controller.signal);

      if (controller.signal.aborted) return;
      this.answered = signatures(next.checked.problems);
      this.published = new Set(next.published);
      this.settle(next.checked);
    } catch (cause: unknown) {
      if (controller.signal.aborted) return;
      const problems = this.last?.problems ?? [];

      this.settle({
        problems,
        note: `Can’t check: ${errorMessage(cause)}`,
        ...(problems.length === 0 ? { nothing: true } : {}),
      });
    } finally {
      if (this.running === controller) {
        this.running = undefined;
        this.schedule();
      }
    }
  }

  private async ask(
    paths: readonly string[],
    signal: AbortSignal,
  ): Promise<{ readonly checked: CheckedProblems; readonly published: readonly string[] }> {
    const {
      diagnostics,
      checkers,
      answer,
      published = [],
    } = await this.connection.call(
      "code.check",
      { folder: this.folder, paths: [...paths], severity: "hint" },
      { signal },
    );
    const reports = new Set(published);
    const unchecked = answer.unchecked?.filter(
      ({ what, files = [what] }) => !files.every((path) => reports.has(path)),
    );
    const unavailable = paths.every((path) => reports.has(path))
      ? undefined
      : unavailableReason(answer);
    const notes = [
      unavailable === undefined ? undefined : `Unavailable: ${unavailable}`,
      unchecked?.length === 0 ? undefined : uncheckedNote({ ...answer, unchecked }),
      answer.declared === undefined ? undefined : `${answer.declared}.`,
    ].filter((note) => note !== undefined);

    return {
      checked: {
        problems: diagnostics.map((found) => ({
          path: found.path,
          line: found.line,
          column: found.column,
          severity: found.severity,
          message: found.message,
          source: found.source ?? null,
          code: found.code ?? null,
        })),
        note: notes.length === 0 ? undefined : notes.join(" "),
        ...(published.length === 0 && checkers.every(({ files }) => files === 0)
          ? { nothing: true }
          : {}),
      },
      published,
    };
  }

  private publish(next: ProblemsState): void {
    if (next.checked === this.state.checked && next.waiting === this.state.waiting) return;
    this.state = next;
    this.listeners.notify();
  }
}
