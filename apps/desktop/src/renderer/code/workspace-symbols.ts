import type { Connection } from "@nyte-ai/sdk/connect";
import { errorMessage } from "../../shared/error-message.ts";
import { servedLanguage } from "../language/languages.ts";
import { requestWorkspaceSymbols } from "../language/lsp-features.ts";
import type { WorkspaceSymbolItem } from "../language/lsp-features.ts";

export const WORKSPACE_SYMBOL_PREFIX = "#";

const SEARCH_MS = 120;

export interface WorkspaceSymbolResults {
  readonly needle: string;
  readonly items: readonly WorkspaceSymbolItem[];
  readonly loading: boolean;
  readonly error: string | undefined;
  /** The languages of the folder whose server gave no answer, and why. */
  readonly unsearched?: string | undefined;
}

const IDLE: WorkspaceSymbolResults = { needle: "", items: [], loading: false, error: undefined };

interface AskedFile {
  readonly path: string;
  readonly language: string | undefined;
}

/**
 * Symbol search as the owner types. It asks the language server of the open file and of one file
 * in each other language of the folder `workspace/symbol`, which answers from the server's index
 * in milliseconds, for the projects that server has loaded. `code.symbols` with a query reads the outline of every file that mentions the text,
 * which takes seconds on a repository, so it is not asked on a keystroke.
 */
export class WorkspaceSymbolSearch {
  private readonly connection: Connection;

  private readonly folder: string;

  private state: WorkspaceSymbolResults = IDLE;

  private readonly listeners = new Set<() => void>();

  private timer: ReturnType<typeof setTimeout> | undefined;

  private abort: AbortController | undefined;

  private languages: {
    readonly files: readonly string[];
    readonly first: ReadonlyMap<string, string>;
  } = { files: [], first: new Map() };

  constructor(connection: Connection, folder: string) {
    this.connection = connection;
    this.folder = folder;
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);

    return () => this.listeners.delete(listener);
  };

  readonly get = (): WorkspaceSymbolResults => this.state;

  update(
    query: string | undefined,
    front: string | undefined,
    files: readonly string[],
  ): void {
    if (query?.startsWith(WORKSPACE_SYMBOL_PREFIX) !== true) {
      this.stop();
      this.publish(IDLE);
      return;
    }
    const needle = query.slice(WORKSPACE_SYMBOL_PREFIX.length).trim();

    if (needle === this.state.needle && this.state.error === undefined) return;
    this.stop();
    if (needle === "") return this.publish(IDLE);
    const asked = this.asked(front, files);

    if (asked.length === 0) {
      return this.publish({ ...IDLE, needle, error: "No file here has symbols to search" });
    }
    this.publish({
      ...this.state,
      needle,
      loading: true,
      error: undefined,
      unsearched: undefined,
    });
    this.timer = setTimeout(() => {
      const controller = new AbortController();

      this.abort = controller;
      void this.ask(asked, needle, controller.signal);
    }, SEARCH_MS);
  }

  private asked(front: string | undefined, files: readonly string[]): readonly AskedFile[] {
    if (this.languages.files !== files) {
      const first = new Map<string, string>();

      for (const path of files) {
        const language = servedLanguage(path);

        if (language !== undefined && !first.has(language)) first.set(language, path);
      }
      this.languages = { files, first };
    }
    const own = front === undefined ? undefined : servedLanguage(front);

    return [
      ...(front === undefined ? [] : [{ path: front, language: own }]),
      ...[...this.languages.first]
        .filter(([language]) => language !== own)
        .map(([language, path]) => ({ path, language })),
    ];
  }

  private async ask(
    asked: readonly AskedFile[],
    needle: string,
    signal: AbortSignal,
  ): Promise<void> {
    const answers = new Map<AskedFile, readonly WorkspaceSymbolItem[]>();
    const failures: { readonly file: AskedFile; readonly reason: string }[] = [];

    await Promise.all(
      asked.map(async (file) => {
        try {
          answers.set(
            file,
            await requestWorkspaceSymbols({
              connection: this.connection,
              folder: this.folder,
              path: file.path,
              query: needle,
              signal,
            }),
          );
        } catch (cause: unknown) {
          failures.push({ file, reason: errorMessage(cause) });
        }
        if (signal.aborted) return;
        const loading = answers.size + failures.length < asked.length;
        const items = asked.flatMap((each) => answers.get(each) ?? []);

        if (loading && items.length === 0) return;
        const unsearched = failures
          .filter(({ file: each }) => each.language !== undefined)
          .map(({ file: each, reason }) => `${each.language ?? ""} wasn’t searched: ${reason}`);

        this.publish({
          needle,
          items,
          loading,
          error:
            !loading && answers.size === 0
              ? unsearched.length === 0
                ? failures[0]?.reason
                : unsearched.join(". ")
              : undefined,
          ...(answers.size === 0 || unsearched.length === 0
            ? {}
            : { unsearched: unsearched.join(". ") }),
        });
      }),
    );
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
