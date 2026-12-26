import type { Connection } from "@nyte-ai/sdk/connect";
import { applyDisplayMode } from "@nyte-ai/ui/appearance";
import "../theme/tokens.stylex.ts";
import { editorSettings } from "../lib/editor-settings.ts";
import { focusedElement } from "../lib/focus-owner.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { ensureHighlighterPreloaded } from "./app-commands.ts";
import { applyAppearance } from "./appearance.ts";
import { mountCode } from "./mount-code.tsx";
import { deviceSettings } from "./settings/device.ts";

declare global {
  interface Window {
    readonly rendererKey: (payload: string) => void;
    readonly fixtureFailure?: string;
  }
}

const FOLDER = "/nyte-files-test";
const DEEP = `${Array.from({ length: 6 }, (_, index) => `folder-number-${String(index)}`).join("/")}/last-folder/index.tsx`;
const FUNCTIONS = 60;

const TEXTS: Readonly<Record<string, string>> = {
  "main.ts": "const greet = 1;\n",
  "src/lib/util.ts": `export const one = 1;\n\nexport const twice = (name: string): string => \`\${greet(name)}\${greet(name)}\`;\n`,
  "long.ts": Array.from(
    { length: FUNCTIONS },
    (_, index) => `function step${String(index)}() {\n  return ${String(index)};\n}\n`,
  ).join(""),
  [DEEP]: "export const deep = 1;\n",
};

const FOUND = ["main.ts", "src/lib/util.ts"].map((path) => {
  const lines = (TEXTS[path] ?? "").split("\n");
  const line = lines.findIndex((text) => text.includes("greet"));
  const text = lines[line] ?? "";

  return {
    path,
    matches: [{ line: line + 1, column: text.indexOf("greet") + 1, length: 5, text }],
  };
});

function answer(method: string, params: Record<string, unknown>): unknown {
  const text = TEXTS[String(params["path"])] ?? "";

  if (method === "documents.read") return { text, version: 1 };
  if (method === "language.tokens") return { types: [], modifiers: [], data: [] };
  if (method === "language.status") return { servers: [] };
  if (method === "language.request" && params["method"] === "textDocument/documentSymbol") {
    return {
      result:
        params["path"] === "long.ts"
          ? Array.from({ length: FUNCTIONS }, (_, index) => ({
              name: `step${String(index)}`,
              kind: 12,
              range: {
                start: { line: index * 3, character: 0 },
                end: { line: index * 3 + 2, character: 1 },
              },
              selectionRange: {
                start: { line: index * 3, character: 9 },
                end: { line: index * 3, character: 14 },
              },
            }))
          : [],
    };
  }

  return {};
}

function stubConnection(): Connection {
  const open = { kind: "open" as const, server: { version: "0.4.0", api: 1 }, fit: "fits" };
  let version = 1;
  const stub = {
    state: { get: () => open, subscribe: (): (() => void) => () => {} },
    wake: () => {},
    close: () => {},
    supports: () => true,
    call: (method: string, params: Record<string, unknown>): Promise<unknown> =>
      Promise.resolve(
        method === "documents.change" ? { version: (version += 1) } : answer(method, params),
      ),
    async *watch(
      method: string,
      params: Record<string, unknown>,
      options?: { readonly signal?: AbortSignal },
    ) {
      if (method === "files.search") {
        yield* FOUND;

        return { truncated: false };
      }
      if (method === "documents.open") {
        yield { text: TEXTS[String(params["path"])] ?? "", version: 1, disk: "present" };
      } else if (method === "files.watch") {
        yield {
          cursor: "1",
          root: FOLDER,
          files: Object.keys(TEXTS).toSorted(),
          ignored: [],
        };
      } else if (method === "git.watch") {
        yield { files: [] };
      } else if (method === "language.diagnostics") {
        yield { diagnostics: [] };
      }
      await new Promise<void>((resolve) => {
        if (options?.signal?.aborted === true) resolve();
        else options?.signal?.addEventListener("abort", () => resolve(), { once: true });
      });

      return undefined;
    },
  };

  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- a stub of the workspace, document and search calls App makes
  return stub as unknown as Connection;
}

function press(
  key: string,
  { code = key, keyCode = 0, modifiers = 0, text }: Partial<Stroke> = {},
): Promise<void> {
  return new Promise((resolve) => {
    document.addEventListener("renderer-key-pressed", () => resolve(), { once: true });
    window.rendererKey(JSON.stringify({ key, code, keyCode, modifiers, text }));
  });
}

interface Stroke {
  readonly code: string;
  readonly keyCode: number;
  readonly modifiers: number;
  readonly text: string;
}

async function type(text: string): Promise<void> {
  for (const character of text) await press(character, { code: "", text: character });
}

const nextFrame = (): Promise<void> =>
  new Promise((resolve) => {
    requestAnimationFrame(() => resolve());
  });

const pause = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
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

  throw new Error(`Timed out waiting for ${what}: ${window.fixtureFailure ?? "no error"}`);
}

function row(path: string): HTMLElement | undefined {
  const tree = document.querySelector("file-tree-container")?.shadowRoot;

  return [...(tree?.querySelectorAll<HTMLElement>('[data-type="item"]') ?? [])].find(
    (found) => found.dataset["itemPath"] === path,
  );
}

function focus(): string | null | undefined {
  const element = focusedElement();

  return element instanceof HTMLElement
    ? (element.dataset["itemPath"] ?? element.getAttribute("role") ?? element.tagName)
    : undefined;
}

function frontText(scope: ParentNode = document): string | undefined {
  for (const element of scope.querySelectorAll("*")) {
    if (element.shadowRoot === null || element.closest("[hidden]") !== null) continue;
    const line = element.shadowRoot.querySelector('[data-line="1"]');

    if (line !== null) return line.textContent.replace(/\n$/u, "");
    const deeper = frontText(element.shadowRoot);

    if (deeper !== undefined) return deeper;
  }

  return undefined;
}

function button(label: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`button[aria-label="${label}"]`);
}

function inside(inner: Element, outer: Element): boolean {
  const a = inner.getBoundingClientRect();
  const b = outer.getBoundingClientRect();

  return (
    a.width > 0 &&
    a.left >= b.left - 1 &&
    a.right <= b.right + 1 &&
    a.top >= b.top - 1 &&
    a.bottom <= b.bottom + 1
  );
}

function whole(element: Element | null | undefined): boolean {
  return element != null && element.clientWidth > 0 && element.scrollWidth <= element.clientWidth;
}

const COMMAND = 4;

async function shot(name: string): Promise<void> {
  if (!("rendererShot" in window)) return;
  await new Promise<void>((resolve) => { document.addEventListener("renderer-shot-taken", () => resolve(), { once: true }); (window as unknown as { rendererShot: (n: string) => void }).rendererShot(name); });
}

async function openMenu(text: string): Promise<void> {
  await press("p", { code: "KeyP", keyCode: 80, modifiers: COMMAND });
  await until(
    () => focusedElement()?.closest('[data-slot="command-popup"]'),
    "the command menu to take the focus",
  );
  await type(text);
}

async function closeMenu(): Promise<void> {
  await press("Escape", { keyCode: 27 });
  await until(
    () => document.querySelector('[data-slot="command-popup"]') === null,
    "the command menu to close",
  );
  await pause(50);
}

async function clickInTree() {
  const main = await until(() => row("main.ts"), "the tree");

  main.focus();
  main.click();
  await until(() => frontText() === "const greet = 1;", "the preview");
  await pause(200);
  const clicked = focus();

  await press("Backspace", { keyCode: 8 });
  await pause(50);
  const text = frontText();

  await press("F2", { keyCode: 113 });
  const field = await until(
    () => document.querySelector<HTMLInputElement>('input[aria-label="New name"]'),
    "the field for a new name",
  );
  const named = field.value;

  await press("Escape", { keyCode: 27 });
  await until(() => !field.isConnected, "the field to close");
  row("main.ts")?.focus();

  return { focus: clicked, text, field: named };
}

async function searchAndBack() {
  await press("F", { code: "KeyF", keyCode: 70, modifiers: COMMAND + 8 });
  const field = await until(() => {
    const found = document.querySelector<HTMLInputElement>('input[aria-label="Search files"]');

    return found !== null && found.clientWidth > 0 ? found : undefined;
  }, "the search field");

  field.focus();
  await type("greet");
  const marks = await until(() => {
    const found = [...document.querySelectorAll("mark")];

    return found.length === 2 ? found : undefined;
  }, "the results");
  const inView = marks.map((mark) => {
    const line = mark.closest('[data-slot="row-primary"]');

    return line !== null && inside(mark, line) && whole(mark);
  });

  document.querySelectorAll<HTMLElement>('[data-search-row="match"]')[1]?.click();
  const place = await until(
    () => /Ln 3, Col (?!1\b)\d+/u.exec(document.body.textContent)?.[0],
    "the caret at the match",
  );
  await shot("search");

  button("Files")?.click();
  await until(() => (field.clientWidth === 0 ? true : undefined), "the files");
  const marked = await until(
    () => row("src/lib/util.ts")?.matches('[data-item-selected="true"]') === true && "src/lib/util.ts",
    "the front file in the tree",
  );

  button("Search")?.click();
  await until(() => field.clientWidth > 0, "the search again");
  const kept = [field.value, document.querySelectorAll('[data-search-row="match"]').length];

  button("Files")?.click();

  return { search: { inView, place, kept }, followed: marked };
}

async function deepFile() {
  await openMenu("index");
  const option = await until(
    () =>
      [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((found) =>
        found.textContent.startsWith("index.tsx"),
      ),
    "the deep file",
  );
  const list = option.closest('[data-slot="command-list"], [role="listbox"]');
  const name = [...option.querySelectorAll("span")].find(
    (span) => span.textContent === "index.tsx",
  );
  const end = [...option.querySelectorAll("span")].find(
    (span) => span.textContent === "/last-folder",
  );
  const palette = {
    name: whole(name),
    end: whole(end),
    sideways: list !== null && list.scrollWidth > list.clientWidth,
  };

  await shot("palette");
  await press("Enter", { keyCode: 13 });
  const bar = await until(() => {
    const crumbs = document.querySelector('nav[aria-label="Breadcrumb"]');

    return crumbs?.textContent.endsWith("index.tsx") === true ? crumbs : undefined;
  }, "the breadcrumbs").catch(async (cause: unknown) => { await shot("fail"); throw cause; });
  const current = bar.querySelector('[aria-current="location"] span:last-child');

  await pause(50);
  await shot("deep");

  return {
    palette,
    breadcrumbs: {
      name: whole(current) && current !== null && inside(current, bar),
      overflows: bar.scrollWidth > bar.clientWidth + 1,
    },
  };
}

async function longOutline() {
  await openMenu("long.ts");
  await press("Enter", { keyCode: 13 });
  const list = await until(
    () => document.querySelector('[aria-label="File structure"]'),
    "the outline",
  );
  const marked = (): boolean => {
    const current = list.querySelector('[aria-current="location"]');

    return current !== null && current.textContent.includes("step50") && inside(current, list);
  };
  const before = marked();

  await press("g", { code: "KeyG", keyCode: 71, modifiers: 2 });
  await until(() => focusedElement()?.closest('[data-slot="command-popup"]'), "Go to Line");
  await type("152");
  await press("Enter", { keyCode: 13 });
  await until(() => document.body.textContent.includes("Ln 152"), "line 152");
  await pause(100);
  await shot("outline");

  return { before, after: marked() };
}

export async function run(): Promise<string> {
  applyDisplayMode("light");
  applyAppearance(deviceSettings);
  ensureHighlighterPreloaded(["typescript"]);
  editorSettings.outline.set(true);
  window.nyteShell = { ...getShellBridge(), platform: "darwin" };

  const view = mountCode({ connection: stubConnection(), folder: FOLDER });

  try {
    view.render();
    const clicked = await clickInTree();

    await openMenu("");
    await closeMenu();
    const menuFromTree = focus();

    await press("Enter", { keyCode: 13 });
    await until(() => focus() === "textbox", "the text to take the focus");
    const entered = focus();

    await openMenu("");
    await closeMenu();
    const closed = focus();

    await type("z");
    await pause(50);
    const menu = { closed, typed: frontText() };
    const searched = await searchAndBack();
    const deep = await deepFile();
    const outline = await longOutline();

    return JSON.stringify({ clicked, entered, menu, menuFromTree, ...searched, ...deep, outline });
  } finally {
    view.unmount();
  }
}
