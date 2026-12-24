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
}

const SETTLE_MS = 200;

const EMPTY: CheckedProblems = { problems: [], note: undefined };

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
 * What `code.check` finds in the open files, which is what `nyte code check` prints for them.
 * The files' language servers report live while the owner types, and that is what marks the
 * text. This list is checked again when what they report for a file is neither what the last
 * check answered for it nor what it was asked against, so a check never follows a report that the
 * check itself caused, as a server that publishes on open does.
 */
export class ProblemsCheck {
  private readonly connection: Connection;

  private readonly folder: string;

  private readonly listeners = listenerSet();

  private state: CheckedProblems | undefined;

  private paths: readonly string[] = [];

  private live: readonly Problem[] = [];

  private asked: { readonly paths: string; readonly live: ReadonlyMap<string, string> } | undefined;

  private answered: ReadonlyMap<string, string> = new Map();

  private timer: ReturnType<typeof setTimeout> | undefined;

  private running: AbortController | undefined;

  constructor(connection: Connection, folder: string) {
    this.connection = connection;
    this.folder = folder;
  }

  readonly subscribe = (listener: () => void): (() => void) => this.listeners.subscribe(listener);

  readonly get = (): CheckedProblems | undefined => this.state;

  update(paths: readonly string[], live: readonly Problem[]): void {
    this.paths = paths;
    this.live = live;
    this.schedule();
  }

  stop(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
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
      this.asked === undefined ? 0 : SETTLE_MS,
    );
  }

  private async check(): Promise<void> {
    if (!this.stale()) return;
    const paths = this.paths.toSorted();
    const controller = new AbortController();

    this.asked = { paths: paths.join("\n"), live: signatures(this.live) };
    this.running = controller;
    try {
      const next = paths.length === 0 ? EMPTY : await this.ask(paths, controller.signal);

      if (controller.signal.aborted) return;
      this.answered = signatures(next.problems);
      this.publish(next);
    } catch (cause: unknown) {
      if (controller.signal.aborted) return;
      this.publish({
        problems: this.state?.problems ?? [],
        note: `Can't check: ${errorMessage(cause)}`,
      });
    } finally {
      if (this.running === controller) {
        this.running = undefined;
        this.schedule();
      }
    }
  }

  private async ask(paths: readonly string[], signal: AbortSignal): Promise<CheckedProblems> {
    const checked = await this.connection.call(
      "code.check",
      { folder: this.folder, paths: [...paths], severity: "hint" },
      { signal },
    );
    const unavailable = unavailableReason(checked.answer);

    return {
      problems: checked.diagnostics.map((found) => ({
        path: found.path,
        line: found.line,
        column: found.column,
        severity: found.severity,
        message: found.message,
        source: found.source ?? null,
        code: found.code ?? null,
      })),
      note:
        unavailable === undefined ? uncheckedNote(checked.answer) : `Unavailable: ${unavailable}`,
    };
  }

  private publish(next: CheckedProblems): void {
    this.state = next;
    this.listeners.notify();
  }
}
