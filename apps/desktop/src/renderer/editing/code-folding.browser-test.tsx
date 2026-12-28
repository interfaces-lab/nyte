import type { Connection } from "@nyte-ai/sdk/connect";
import { applyDisplayMode } from "@nyte-ai/ui/appearance";
import "../theme/tokens.stylex.ts";
import { ensureHighlighterPreloaded } from "../code/app-commands.ts";
import { applyAppearance } from "../code/appearance.ts";
import { mountCode } from "../code/mount-code.tsx";
import { deviceSettings } from "../code/settings/device.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";

declare global {
  interface Window {
    readonly rendererKey: (payload: string) => void;
    readonly fixtureFailure?: string;
  }
}

const FOLDER = "/tmp/nyte-code-folding-test";
const PATH = "src/report.ts";

const TEXT = [
  'import { readFile } from "node:fs/promises";',
  'import { join } from "node:path";',
  "",
  "interface Entry {",
  "  readonly path: string;",
  "  readonly bytes: number;",
  "  readonly changed: Date;",
  "}",
  "",
  "/**",
  " * Sums the sizes of the files under a folder, by extension.",
  " * Files that can't be read count as empty.",
  " */",
  "export async function sizeReport(folder: string, names: readonly string[]) {",
  "  const entries = await Promise.all(names.map((name) => measure(join(folder, name))));",
  "  const byExtension = Object.groupBy(entries, (entry) => extension(entry.path));",
  "  const totals = new Map<string, number>();",
  "",
  "  for (const [ext, group] of Object.entries(byExtension)) {",
  "    let sum = 0;",
  "    for (const entry of group ?? []) {",
  "      if (entry.bytes > 0) {",
  "        sum += entry.size;",
  "      }",
  "    }",
  "    totals.set(ext, sum);",
  "  }",
  "",
  "  return { totals, largest: entries.toSorted((a, b) => b.bytes - a.bytes).slice(0, 3) };",
  "}",
  "",
  "async function measure(path: string): Promise<Entry> {",
  '  const text = await readFile(path, "utf8").catch(() => "");',
  "  return { path, bytes: text.length, changed: new Date() };",
  "}",
  "",
  "function extension(path: string) {",
  '  const dot = path.lastIndexOf(".");',
  '  return dot === -1 ? "" : path.slice(dot + 1);',
  "}",
  "",
].join("\n");

const RANGES = [
  [0, 1, 33],
  [3, 7, 1],
  [9, 12, 3],
  [13, 29, 1],
  [18, 18, 25],
  [18, 26, 3],
  [20, 20, 35],
  [20, 24, 5],
  [21, 23, 7],
  [28, 28, 87],
  [31, 34, 1],
  [33, 33, 58],
  [36, 39, 1],
].map(([startLine, endLine, endCharacter]) => ({ startLine, endLine, endCharacter }));

const ERROR = {
  range: { start: { line: 22, character: 21 }, end: { line: 22, character: 25 } },
  severity: 1,
  message: "Property 'size' does not exist on type 'Entry'.",
  source: "ts",
};

function stubConnection(): Connection {
  const open = {
    kind: "open" as const,
    server: { version: "0.4.0", api: 1, started_at: "2026-01-01T00:00:00Z" },
    fit: "fits",
  };
  const stub = {
    state: { get: () => open, subscribe: (): (() => void) => () => {} },
    wake: () => {},
    close: () => {},
    supports: (method: string) => !method.startsWith("code."),
    call: (method: string, params: Record<string, unknown>): Promise<unknown> => {
      switch (method) {
        case "documents.read":
          return Promise.resolve({ text: TEXT, version: 1 });
        case "language.request":
          return Promise.resolve({
            result: params["method"] === "textDocument/foldingRange" ? RANGES : null,
          });
        case "language.tokens":
          return Promise.resolve({ types: [], modifiers: [], data: [] });
        case "language.status":
          return Promise.resolve({ servers: [] });
        default:
          return Promise.resolve({});
      }
    },
    async *watch(method: string, _params: unknown, options?: { readonly signal?: AbortSignal }) {
      const aborted = new Promise<void>((resolve) => {
        if (options?.signal?.aborted === true) resolve();
        else options?.signal?.addEventListener("abort", () => resolve(), { once: true });
      });

      if (method === "documents.open") {
        yield { text: TEXT, version: 1, disk: "present" };
      } else if (method === "files.watch") {
        yield { cursor: "1", root: FOLDER, files: [PATH], ignored: [] };
      } else if (method === "git.watch") {
        yield { files: [] };
      } else if (method === "language.diagnostics") {
        yield { diagnostics: [ERROR] };
      } else if (method === "review.watch") {
        yield { files: [] };
      }

      await aborted;
    },
  };

  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- a stub of the workspace, document and language calls App makes
  return stub as unknown as Connection;
}

const KEYS: Readonly<Record<string, { readonly code: string; readonly keyCode: number }>> = {
  ArrowDown: { code: "ArrowDown", keyCode: 40 },
  ArrowUp: { code: "ArrowUp", keyCode: 38 },
  Enter: { code: "Enter", keyCode: 13 },
  "[": { code: "BracketLeft", keyCode: 219 },
  "]": { code: "BracketRight", keyCode: 221 },
  f: { code: "KeyF", keyCode: 70 },
  g: { code: "KeyG", keyCode: 71 },
  k: { code: "KeyK", keyCode: 75 },
};

const ALT = 1;

const CTRL = 2;

const META = 4;

function send(payload: object): Promise<void> {
  return new Promise((resolve) => {
    const done = (): void => {
      document.removeEventListener("renderer-key-pressed", done);
      resolve();
    };

    document.addEventListener("renderer-key-pressed", done);
    window.rendererKey(JSON.stringify(payload));
  });
}

async function press(key: string, modifiers = 0): Promise<void> {
  await send({ key, ...KEYS[key], modifiers });
}

async function type(text: string): Promise<void> {
  for (const character of text) {
    await send({ key: character, code: "", keyCode: 0, text: character });
  }
}

const nextFrame = (): Promise<void> =>
  new Promise((resolve) => {
    requestAnimationFrame(() => resolve());
  });

async function until<Value>(
  read: () => Value | undefined | null | false,
  what: string,
): Promise<Value> {
  for (let frame = 0; frame < 240; frame += 1) {
    const value = read();

    if (value !== undefined && value !== null && value !== false) return value;
    await nextFrame();
  }

  throw new Error(
    `Timed out waiting for ${what}, caret on ${String(caretLine())}, focus in ${document.activeElement?.tagName ?? "nothing"}: ${window.fixtureFailure ?? "no error"}`,
  );
}

function editorRoot(scope: Document | ShadowRoot = document): ShadowRoot | null {
  for (const element of scope.querySelectorAll("*")) {
    const inner = element.shadowRoot;

    if (inner === null) continue;
    if (inner.querySelector("[data-line]") !== null) return inner;
    const deeper = editorRoot(inner);

    if (deeper !== null) return deeper;
  }

  return null;
}

function foldControl(line: number): HTMLButtonElement | null {
  return document.querySelector(`[slot="nyte-fold-${String(line)}"] button`);
}

function shownLines(root: ShadowRoot): number[] {
  return [...root.querySelectorAll<HTMLElement>("[data-line]")].map((row) =>
    Number(row.dataset["line"]),
  );
}

function foldedLines(root: ShadowRoot): number[] {
  return shownLines(root).filter((line) => placeholder(root, line)?.content === '"⋯"');
}

function placeholder(root: ShadowRoot, line: number): CSSStyleDeclaration | undefined {
  const last = root.querySelector(`[data-line="${String(line)}"]`)?.lastElementChild;

  return last === null || last === undefined ? undefined : getComputedStyle(last, "::after");
}

function caretLine(): number | undefined {
  const found = /Ln (\d+), Col/u.exec(document.body.textContent);

  return found === null ? undefined : Number(found[1]);
}

export async function run(): Promise<string> {
  window.nyteShell = { ...getShellBridge(), platform: "darwin" };
  applyDisplayMode("dark");
  applyAppearance(deviceSettings);
  ensureHighlighterPreloaded(["typescript"]);

  const view = mountCode({
    connection: stubConnection(),
    folder: FOLDER,
    initialTab: { kind: "file", path: PATH },
  });

  try {
    view.render();

    const shadow = await until(editorRoot, "the editor");

    await until(() => foldControl(19), "the fold controls");
    const controls = [...document.querySelectorAll<HTMLElement>('[slot^="nyte-fold-"]')]
      .map((slot) => Number(slot.slot.slice("nyte-fold-".length)))
      .filter((line) => line <= 32)
      .toSorted((left, right) => left - right);
    const title = foldControl(19)?.title;

    await until(() => shadow.querySelector("[data-marker-error]"), "the error on line 23");

    foldControl(19)?.click();
    await until(() => !shownLines(shadow).includes(20), "lines 20 to 26 to hide");
    const folded = {
      shown: shownLines(shadow).filter((line) => line >= 18 && line <= 28),
      placeholders: foldedLines(shadow),
      title: foldControl(19)?.title,
      hiddenMarkers: shadow.querySelectorAll("[data-marker-error]").length,
    };

    foldControl(32)?.click();
    await until(() => foldedLines(shadow).includes(32), "line 32 to fold");
    const plain = placeholder(shadow, 32)?.color;
    const errorInk = placeholder(shadow, 19)?.color;

    const row = shadow.querySelector<HTMLElement>('[data-line="32"]');
    const box = row?.getBoundingClientRect();

    row?.lastElementChild?.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        composed: true,
        clientX: (box?.right ?? 0) - 2,
        clientY: (box?.top ?? 0) + 4,
      }),
    );
    await until(() => shownLines(shadow).includes(33), "a press on the placeholder to unfold");

    for (let step = 0; step < 40 && (caretLine() ?? 0) < 19; step += 1) {
      await press("ArrowDown");
      await nextFrame();
    }
    await until(() => caretLine() === 19, "the caret on line 19");
    await press("ArrowDown");
    await until(() => caretLine() !== 19, "the caret to leave line 19");
    const below = caretLine();

    await press("ArrowUp");
    await until(() => caretLine() === 19, "the caret back on line 19");

    await press("]", ALT | META);
    await until(() => shownLines(shadow).includes(20), "the fold to open");

    for (let step = 0; step < 10 && (caretLine() ?? 0) < 22; step += 1) {
      await press("ArrowDown");
      await nextFrame();
    }
    await until(() => caretLine() === 22, "the caret on line 22");
    await press("[", ALT | META);
    await until(() => foldedLines(shadow).includes(22), "line 22 to fold");
    const innermost = { placeholders: foldedLines(shadow), caret: caretLine() };

    await press("f", META);
    await type("sum +=");
    await until(() => shownLines(shadow).includes(23), "the find match to unfold line 22");
    await until(() => caretLine() === 23, "the caret on the match");

    foldControl(19)?.click();
    await until(() => foldedLines(shadow).includes(19), "line 19 to fold around the match");
    const matchInk = placeholder(shadow, 19)?.color;
    const caretAfterFold = caretLine();

    document.querySelector<HTMLButtonElement>('[aria-label="Close find"]')?.click();
    await until(() => document.querySelector('[role="search"]') === null, "find to close");
    await until(() => placeholder(shadow, 19)?.color === errorInk, "the match mark to go");

    await press("k", META);
    await type("Fold All");
    await press("Enter");
    await until(() => foldedLines(shadow).length === 6, "every range to fold");
    const all = foldedLines(shadow);

    await press("g", CTRL);
    await until(() => document.activeElement instanceof HTMLInputElement, "the Go to Line field");
    await type("23");
    await press("Enter");
    await until(() => shownLines(shadow).includes(23), "Go to Line to open the folds around 23");
    const wentTo = { placeholders: foldedLines(shadow), caret: caretLine() };

    await press("k", META);
    await type("Unfold All");
    await press("Enter");
    await until(() => foldedLines(shadow).length === 0, "every range to open");

    return JSON.stringify({
      controls,
      title,
      folded,
      marked: { errorDiffers: errorInk !== plain, matchDiffers: matchInk !== errorInk },
      below,
      innermost,
      caretAfterFold,
      all,
      wentTo,
    });
  } finally {
    view.unmount();
  }
}
