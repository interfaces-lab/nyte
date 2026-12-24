import type { Connection } from "@nyte-ai/sdk/connect";
import { errorMessage } from "../../shared/error-message.ts";
import {
  searchSymbols,
  SYMBOLS_NEED_FILE,
  unavailableReason,
  uncheckedNote,
} from "../language/engine.ts";
import type { SymbolsFound } from "../language/engine.ts";
import type { WorkspaceSymbolItem } from "../language/symbols.ts";

export const WORKSPACE_SYMBOL_PREFIX = "#";

const SEARCH_MS = 120;

export interface WorkspaceSymbolResults {
  readonly needle: string;
  readonly items: readonly WorkspaceSymbolItem[];
  readonly loading: boolean;
  readonly error: string | undefined;
  /** What the list leaves out: matches past the first, and what a partial search did not read. */
  readonly note: string | undefined;
}

const IDLE: WorkspaceSymbolResults = {
  needle: "",
  items: [],
  loading: false,
  error: undefined,
  note: undefined,
};

function listNote(found: SymbolsFound): string | undefined {
  const cut =
    found.total > found.items.length
      ? `First ${String(found.items.length)} of ${String(found.total)}.`
      : undefined;
  const parts = [cut, uncheckedNote(found.answer)].filter((part) => part !== undefined);

  return parts.length === 0 ? undefined : parts.join(" ");
}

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
    if (path === undefined && !this.connection.supports("code.symbols")) {
      return this.publish({ ...IDLE, needle, error: SYMBOLS_NEED_FILE });
    }
    this.publish({ ...this.state, needle, loading: true, error: undefined });
    this.timer = setTimeout(() => {
      const controller = new AbortController();

      this.abort = controller;
      void searchSymbols({
        connection: this.connection,
        folder: this.folder,
        path,
        query: needle,
        signal: controller.signal,
      }).then(
        (found) => {
          if (!controller.signal.aborted) {
            this.publish({
              needle,
              items: found.items,
              loading: false,
              error: unavailableReason(found.answer),
              note: listNote(found),
            });
          }
        },
        (cause: unknown) => {
          if (!controller.signal.aborted) {
            this.publish({ ...IDLE, needle, error: errorMessage(cause) });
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
