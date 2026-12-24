import type { Connection } from "@nyte-ai/sdk/connect";
import { errorMessage } from "../../shared/error-message.ts";
import { requestWorkspaceSymbols } from "../language/lsp-features.ts";
import type { WorkspaceSymbolItem } from "../language/lsp-features.ts";

export const WORKSPACE_SYMBOL_PREFIX = "#";

const SEARCH_MS = 120;

export interface WorkspaceSymbolResults {
  readonly needle: string;
  readonly items: readonly WorkspaceSymbolItem[];
  readonly loading: boolean;
  readonly error: string | undefined;
}

const IDLE: WorkspaceSymbolResults = { needle: "", items: [], loading: false, error: undefined };

/**
 * Symbol search as the owner types. It asks the open file's language server `workspace/symbol`,
 * which answers from the server's index in milliseconds, for the projects that server has
 * loaded. `code.symbols` with a query reads the outline of every file that mentions the text,
 * which takes seconds on a repository, so it is not asked on a keystroke.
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

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);

    return () => this.listeners.delete(listener);
  };

  readonly get = (): WorkspaceSymbolResults => this.state;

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
