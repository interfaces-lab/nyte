import { registerCustomTheme } from "@pierre/diffs";
import { WorkerPoolContext } from "@pierre/diffs/react";
import { WorkerPoolManager } from "@pierre/diffs/worker";
import type {
  WorkerInitializationRenderOptions,
  WorkerPoolOptions,
  WorkerRequest,
  WorkerResponse,
} from "@pierre/diffs/worker";
import PierreDiffWorkerUrl from "@pierre/diffs/worker/worker-portable.js?url";
import { useSyncExternalStore } from "react";
import type { ReactElement, ReactNode } from "react";
import {
  codeThemes,
  editorThemes,
  textmateCodeThemes,
  textmateEditorThemes,
} from "./code-themes.ts";

const POOL_SIZE = Math.max(2, Math.min(6, Math.floor((navigator.hardwareConcurrency || 4) / 2)));

class OnDemandWorker extends EventTarget implements Worker {
  onmessage: ((this: Worker, event: MessageEvent<WorkerResponse>) => void) | null = null;

  onmessageerror: ((this: Worker, event: MessageEvent) => void) | null = null;

  onerror: ((this: AbstractWorker, event: ErrorEvent) => void) | null = null;

  private worker: Worker | undefined;

  private readonly setup: WorkerRequest[] = [];

  private readonly replayed = new Set<string>();

  private rendering: string | undefined;

  postMessage(request: WorkerRequest): void {
    const render = request.type === "file" || request.type === "diff";

    if (render) this.rendering = request.id;
    else this.setup.push(request);

    if (this.worker !== undefined) {
      this.worker.postMessage(request);

      return;
    }

    if (render) {
      this.start().postMessage(request);

      return;
    }

    queueMicrotask(() =>
      this.deliver({
        type: "success",
        requestType: request.type,
        id: request.id,
        sentAt: Date.now(),
      }),
    );
  }

  terminate(): void {
    this.worker?.terminate();
    this.worker = undefined;
  }

  private start(): Worker {
    const worker = new Worker(PierreDiffWorkerUrl, { type: "module" });

    worker.addEventListener("message", (event: MessageEvent<WorkerResponse>) => {
      const response = event.data;

      if (!this.replayed.delete(response.id)) {
        if (response.id === this.rendering) this.rendering = undefined;
        this.deliver(response);

        return;
      }

      if (response.type !== "error" || this.worker !== worker) return;
      worker.terminate();
      this.worker = undefined;
      this.replayed.clear();
      const rendering = this.rendering;
      this.rendering = undefined;

      if (rendering !== undefined) this.deliver({ ...response, id: rendering });
    });

    worker.addEventListener("error", (event) => {
      const copy = new ErrorEvent("error", { message: event.message, error: event.error });

      this.dispatchEvent(copy);
      this.onerror?.call(this, copy);
    });

    for (const request of this.setup) {
      this.replayed.add(request.id);
      worker.postMessage(request);
    }

    this.worker = worker;

    return worker;
  }

  private deliver(data: WorkerResponse): void {
    const event = new MessageEvent("message", { data });

    this.dispatchEvent(event);
    this.onmessage?.call(this, event);
  }
}

const POOL_IDLE_MS = 30_000;

const MAIN_THREAD_MAX_CHARACTERS = 100_000;

const poolOptions = {
  workerFactory: () => new OnDemandWorker(),
  poolSize: POOL_SIZE,
  totalASTLRUCacheSize: 240,
  mainThreadMaxCharacters: MAIN_THREAD_MAX_CHARACTERS,
} satisfies WorkerPoolOptions;

registerCustomTheme("nyte-light", async () => codeThemes.light, "zed");
registerCustomTheme("nyte-light", async () => textmateCodeThemes.light, "textmate");

registerCustomTheme("nyte-dark", async () => codeThemes.dark, "zed");
registerCustomTheme("nyte-dark", async () => textmateCodeThemes.dark, "textmate");

registerCustomTheme("nyte-editor-light", async () => editorThemes.light, "zed");
registerCustomTheme("nyte-editor-light", async () => textmateEditorThemes.light, "textmate");

registerCustomTheme("nyte-editor-dark", async () => editorThemes.dark, "zed");
registerCustomTheme("nyte-editor-dark", async () => textmateEditorThemes.dark, "textmate");

export const PIERRE_HIGHLIGHTER_OPTIONS = {
  theme: { light: "nyte-light", dark: "nyte-dark" },
  preferredHighlighter: "shiki-js",
} as const;

/** For surfaces outside the worker pool that never draw diff tints: the editor and its peeks. */
export const PIERRE_EDITOR_HIGHLIGHTER_OPTIONS = {
  theme: { light: "nyte-editor-light", dark: "nyte-editor-dark" },
  preferredHighlighter: "shiki-js",
} as const;

/** A theme for code other than Nyte's: one Shiki bundles, by name, or a TextMate theme. */
export type SyntaxTheme =
  | { readonly kind: "bundled"; readonly name: string }
  | {
      readonly kind: "textmate";
      readonly theme: {
        readonly name: string;
        readonly type: "light" | "dark";
        readonly colors: Record<string, string>;
        readonly tokenColors: {
          name?: string;
          scope?: string | string[];
          settings: { foreground?: string; background?: string; fontStyle?: string };
        }[];
      };
    };

/** The highlighter and the light and dark themes a surface colors code with. */
export interface HighlighterOptions {
  readonly theme: { readonly light: string; readonly dark: string };
  readonly preferredHighlighter: typeof PIERRE_HIGHLIGHTER_OPTIONS.preferredHighlighter;
}

const syntaxThemeNames = new Map<string, string>();

const syntaxListeners = new Set<() => void>();

let codeOptions: HighlighterOptions = PIERRE_HIGHLIGHTER_OPTIONS;

let editorOptions: HighlighterOptions = PIERRE_EDITOR_HIGHLIGHTER_OPTIONS;

/**
 * Colors code with the picked themes, or Nyte's where none is picked, in the surfaces that render on the main
 * thread and read the current options: the worker pool keeps Nyte's.
 */
export function setSyntaxThemes(themes: {
  readonly light: SyntaxTheme | null;
  readonly dark: SyntaxTheme | null;
}): void {
  const light = syntaxThemeName(themes.light);
  const dark = syntaxThemeName(themes.dark);

  const code = {
    light: light ?? PIERRE_HIGHLIGHTER_OPTIONS.theme.light,
    dark: dark ?? PIERRE_HIGHLIGHTER_OPTIONS.theme.dark,
  };

  if (code.light === codeOptions.theme.light && code.dark === codeOptions.theme.dark) return;

  codeOptions = { ...PIERRE_HIGHLIGHTER_OPTIONS, theme: code };
  editorOptions = {
    ...PIERRE_EDITOR_HIGHLIGHTER_OPTIONS,
    theme: {
      light: light ?? PIERRE_EDITOR_HIGHLIGHTER_OPTIONS.theme.light,
      dark: dark ?? PIERRE_EDITOR_HIGHLIGHTER_OPTIONS.theme.dark,
    },
  };
  for (const listener of syntaxListeners) listener();
}

/** The options for diffs and chat, with the picked themes. */
export function codeHighlighterOptions(): HighlighterOptions {
  return codeOptions;
}

/** The options for the editor and its peeks, with the picked themes. */
export function editorHighlighterOptions(): HighlighterOptions {
  return editorOptions;
}

function subscribeSyntaxThemes(listener: () => void): () => void {
  syntaxListeners.add(listener);

  return () => syntaxListeners.delete(listener);
}

export function useCodeHighlighterOptions(): HighlighterOptions {
  return useSyncExternalStore(
    subscribeSyntaxThemes,
    codeHighlighterOptions,
    codeHighlighterOptions,
  );
}

export function useEditorHighlighterOptions(): HighlighterOptions {
  return useSyncExternalStore(
    subscribeSyntaxThemes,
    editorHighlighterOptions,
    editorHighlighterOptions,
  );
}

function syntaxThemeName(theme: SyntaxTheme | null): string | null {
  if (theme === null) return null;

  if (theme.kind === "bundled") return theme.name;
  const key = JSON.stringify(theme.theme);
  const known = syntaxThemeNames.get(key);

  if (known !== undefined) return known;
  const name = `nyte-user-${String(syntaxThemeNames.size)}`;

  syntaxThemeNames.set(key, name);
  registerCustomTheme(name, async () => ({ ...theme.theme, name }));

  return name;
}

export const PIERRE_TREE_CSS = `
:host {
  --trees-action-lane-width-override: 24px;
}
[data-type="context-menu-trigger"] {
  margin: 0;
  height: var(--trees-row-height);
}
@media (pointer: coarse) {
  :host {
    --trees-action-lane-width-override: 44px;
  }
}
@media (hover: hover) and (pointer: fine) {
  [data-type="item"]:not(:hover, :focus-visible, [data-item-selected="true"], [data-item-focused="true"], [data-item-context-hover="true"]) [data-item-action-affordance] {
    visibility: hidden;
  }
}
`;

export const PIERRE_TOKEN_CSS = `
[data-line] span,
[data-edit-prediction-suffix] span {
  font-weight: var(--diffs-token-light-font-weight, inherit);
  font-style: var(--diffs-token-light-font-style, inherit);
  text-decoration: var(--diffs-token-light-text-decoration, inherit);
}
`;

const highlighterOptions = {
  ...PIERRE_HIGHLIGHTER_OPTIONS,
  lineDiffType: "word",
} satisfies WorkerInitializationRenderOptions;

interface SharedPool {
  readonly pool: WorkerPoolManager;
  surfaces: number;
  idle: number | undefined;
}

let shared: SharedPool | undefined;

function sharedPool(): WorkerPoolManager {
  if (shared === undefined) {
    const entry: SharedPool = {
      pool: new WorkerPoolManager(poolOptions, highlighterOptions),
      surfaces: 0,
      idle: undefined,
    };

    entry.idle = window.setTimeout(() => releaseIdle(entry), POOL_IDLE_MS);
    shared = entry;
  }

  return shared.pool;
}

function releaseIdle(entry: SharedPool): void {
  entry.idle = undefined;
  entry.pool.terminate();

  if (shared === entry) shared = undefined;
}

function retain(): () => void {
  const entry = shared;

  if (entry === undefined) return () => {};

  window.clearTimeout(entry.idle);
  entry.idle = undefined;
  entry.surfaces += 1;

  return () => {
    entry.surfaces -= 1;

    if (entry.surfaces === 0) {
      entry.idle = window.setTimeout(() => releaseIdle(entry), POOL_IDLE_MS);
    }
  };
}

export function PierreWorkerProvider({ children }: { readonly children: ReactNode }): ReactElement {
  const pool = useSyncExternalStore(retain, sharedPool, sharedPool);

  return <WorkerPoolContext value={pool}>{children}</WorkerPoolContext>;
}
