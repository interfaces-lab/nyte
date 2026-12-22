import type { Connection } from "@nyte-ai/sdk/connect";
import { errorMessage } from "../../shared/error-message.ts";
import { requestWorkspaceSymbols } from "../language/lsp-features.ts";
import type { WorkspaceSymbolItem } from "../language/lsp-features.ts";

/** The prefix that turns the command menu into the project's symbol search. */
export const WORKSPACE_SYMBOL_PREFIX = "#";

const SEARCH_MS = 120;

/** What the project's symbol search shows: the answer to `needle`, or the search still running for it. */
export interface WorkspaceSymbolResults {
  /** The query after the `#` prefix, trimmed. */
  readonly needle: string;
  /** The symbols found, or the previous answer's while `loading`. */
  readonly items: readonly WorkspaceSymbolItem[];
  /** Whether a search for `needle` is still running. */
  readonly loading: boolean;
  /** Why the search failed, or undefined when it didn't. */
  readonly error: string | undefined;
}

const IDLE: WorkspaceSymbolResults = { needle: "", items: [], loading: false, error: undefined };

/**
 * Searches the project's symbols with `workspace/symbol` as the command menu's query changes. The request goes
 * through `language.request` with a file's path, which picks the language server that answers it.
 */
export class WorkspaceSymbolSearch {
  private readonly connection: Connection;

  private readonly folder: string;

  private state: WorkspaceSymbolResults = IDLE;

  private readonly listeners = new Set<() => void>();

  private timer: ReturnType<typeof setTimeout> | undefined;

  private abort: AbortController | undefined;

  constructor(connection: Connection, folder: string) {
    this.connection = connection;
    this.folder = folder;
  }

  /** Calls `listener` whenever the results change. Returns the function that stops it. */
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);

    return () => this.listeners.delete(listener);
  };

  /** The results now, for `useSyncExternalStore`. */
  readonly get = (): WorkspaceSymbolResults => this.state;

  /**
   * Follows the command menu's query, searching once it pauses. A query without the `#` prefix clears the
   * results. `path` is the file whose language server to ask, or undefined when no source file is open.
   */
  update(query: string | undefined, path: string | undefined): void {
    if (query?.startsWith(WORKSPACE_SYMBOL_PREFIX) !== true) {
      this.stop();
      this.publish(IDLE);
      return;
    }
    const needle = query.slice(WORKSPACE_SYMBOL_PREFIX.length).trim();

    if (needle === this.state.needle && this.state.error === undefined) return;
    this.stop();
    if (needle === "") return this.publish(IDLE);
    if (path === undefined) {
      return this.publish({
        ...IDLE,
        needle,
        error: "Open a source file to search its project's symbols",
      });
    }
    this.publish({ ...this.state, needle, loading: true, error: undefined });
    this.timer = setTimeout(() => {
      const controller = new AbortController();

      this.abort = controller;
      void requestWorkspaceSymbols({
        connection: this.connection,
        folder: this.folder,
        path,
        query: needle,
        signal: controller.signal,
      }).then(
        (items) => {
          if (!controller.signal.aborted) {
            this.publish({ needle, items, loading: false, error: undefined });
          }
        },
        (cause: unknown) => {
          if (!controller.signal.aborted) {
            this.publish({ needle, items: [], loading: false, error: errorMessage(cause) });
          }
        },
      );
    }, SEARCH_MS);
  }

  private stop(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.abort?.abort();
    this.abort = undefined;
  }

  private publish(next: WorkspaceSymbolResults): void {
    if (next === this.state) return;
    this.state = next;
    for (const listener of this.listeners) listener();
  }
}
