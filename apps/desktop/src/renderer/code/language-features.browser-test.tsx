import type { Connection } from "@nyte-ai/sdk/connect";
import { applyDisplayMode } from "@nyte-ai/ui/appearance";
import "../theme/tokens.stylex.ts";
import { ensureHighlighterPreloaded } from "./app-commands.ts";
import { applyAppearance } from "./appearance.ts";
import { mountCode } from "./mount-code.tsx";
import { deviceSettings } from "./settings/device.ts";

declare global {
  interface Window {
    readonly rendererKey: (payload: string) => void;
    readonly rendererMouse: (payload: string) => void;
    readonly fixtureFailure?: string;
  }
}

const FOLDER = "/tmp/nyte-language-test";
const PATH = "src/view.tsx";
const TEXT = "let count = 1;\ncount = count + 1;\nconst view = <div>hi</div>;\n";

interface Position {
  readonly line: number;
  readonly character: number;
}

const span = (line: number, start: number, end: number) => ({
  start: { line, character: start },
  end: { line, character: end },
});

const OVERLOADS = [
  { label: "pick(a: number): number", parameters: [{ label: "a: number" }] },
  {
    label: "pick(a: string, b: boolean): string",
    parameters: [{ label: "a: string" }, { label: "b: boolean" }],
  },
];

function readPosition(params: unknown): Position | undefined {
  if (typeof params !== "object" || params === null || !("position" in params)) return undefined;
  const { position } = params;

  return typeof position === "object" &&
    position !== null &&
    "line" in position &&
    "character" in position &&
    typeof position.line === "number" &&
    typeof position.character === "number"
    ? { line: position.line, character: position.character }
    : undefined;
}

function answer(method: string, params: unknown): unknown {
  const position = readPosition(params);
  const at = (line: number, from: number, to: number): boolean =>
    position?.line === line && position.character >= from && position.character <= to;

  switch (method) {
    case "textDocument/documentHighlight":
      return at(0, 4, 9) || at(1, 0, 5) || at(1, 8, 13)
        ? [
            { range: span(0, 4, 9), kind: 3 },
            { range: span(1, 0, 5), kind: 3 },
            { range: span(1, 8, 13), kind: 2 },
          ]
        : [];
    case "textDocument/linkedEditingRange":
      return at(2, 14, 17) || at(2, 22, 25)
        ? { ranges: [span(2, 14, 17), span(2, 22, 25)], wordPattern: "[a-zA-Z0-9]*" }
        : null;
    case "textDocument/hover":
      return at(0, 4, 9) ? { contents: "The running total." } : null;
    case "textDocument/completion":
      return [
        { label: "pick", kind: 3, insertTextFormat: 2, insertText: "pick(${1:a}, ${2:b})$0" },
      ];
    case "completionItem/resolve":
      return params;
    case "textDocument/codeAction":
      return [
        {
          title: "Extract to function",
          kind: "refactor.extract.function",
          command: { title: "Extract", command: "_typescript.applyRefactoring", arguments: [1] },
        },
        {
          title: "Move declaration count",
          kind: "refactor.move.moveDeclaration",
          command: { title: "Move", command: "gopls.move_declaration", arguments: [{}] },
        },
      ];
    case "codeAction/resolve":
      return params;
    case "textDocument/signatureHelp":
      return at(4, 5, 9)
        ? {
            signatures: OVERLOADS,
            activeSignature: 1,
            activeParameter: (position?.character ?? 0) >= 7 ? 1 : 0,
          }
        : null;
    default:
      return null;
  }
}

function stubConnection(requests: string[], commands: unknown[]): Connection {
  let version = 1;
  const open = { kind: "open" as const, server: { version: "0.4.0", api: 1 }, fit: "fits" };
  const stub = {
    state: {
      get: () => open,
      subscribe: (): (() => void) => () => {},
    },
    wake: () => {},
    close: () => {},
    supports: () => true,
    call: (method: string, params: Record<string, unknown>): Promise<unknown> => {
      if (method.startsWith("code.")) requests.push(method);
      switch (method) {
        case "documents.read":
          return Promise.resolve({ text: TEXT, version });
        case "documents.change":
          version += 1;

          return Promise.resolve({ version });
        case "language.request": {
          const lsp = String(params["method"]);

          requests.push(lsp);
          if (lsp === "workspace/executeCommand") commands.push(params["params"]);

          return Promise.resolve({
            result: answer(lsp, params["params"]),
          });
        }
        case "language.tokens":
          return Promise.resolve({ types: [], modifiers: [], data: [] });
        case "language.status":
          return Promise.resolve({ servers: [] });
        default:
          return Promise.resolve({});
      }
    },
    async *watch(method: string, _params: unknown, options?: { readonly signal?: AbortSignal }) {
      if (method === "documents.open") {
        yield { text: TEXT, version: 1, disk: "present" };
      } else if (method === "files.watch") {
        yield { cursor: "1", root: FOLDER, files: [PATH], ignored: [] };
      } else if (method === "git.watch") {
        yield { files: [] };
      } else if (method === "language.diagnostics") {
        yield { diagnostics: [] };
      } else if (method === "review.watch") {
        yield { files: [] };
      }

      await new Promise<void>((resolve) => {
        if (options?.signal?.aborted === true) resolve();
        else options?.signal?.addEventListener("abort", () => resolve(), { once: true });
      });
    },
  };

  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- a stub of the workspace, document and language calls App makes
  return stub as unknown as Connection;
}

const KEYS: Readonly<Record<string, { readonly code: string; readonly keyCode: number }>> = {
  ArrowUp: { code: "ArrowUp", keyCode: 38 },
  ArrowRight: { code: "ArrowRight", keyCode: 39 },
  Enter: { code: "Enter", keyCode: 13 },
  Tab: { code: "Tab", keyCode: 9 },
  Escape: { code: "Escape", keyCode: 27 },
  ".": { code: "Period", keyCode: 190 },
};

function press(key: string, modifiers = 0): Promise<void> {
  return new Promise((resolve) => {
    const done = (): void => {
      document.removeEventListener("renderer-key-pressed", done);
      resolve();
    };
    const known = KEYS[key];

    document.addEventListener("renderer-key-pressed", done);
    window.rendererKey(
      JSON.stringify(
        known === undefined
          ? { key, code: key === " " ? "Space" : "", keyCode: key === " " ? 32 : 0, modifiers }
          : { key, ...known, modifiers },
      ),
    );
  });
}

function moveMouse(x: number, y: number): void {
  window.rendererMouse(JSON.stringify({ type: "mouseMoved", x, y }));
}

async function type(text: string): Promise<void> {
  for (const character of text) {
    await new Promise<void>((resolve) => {
      const done = (): void => {
        document.removeEventListener("renderer-key-pressed", done);
        resolve();
      };

      document.addEventListener("renderer-key-pressed", done);
      window.rendererKey(
        JSON.stringify(
          character === "\n"
            ? { key: "Enter", code: "Enter", keyCode: 13, text: "\r" }
            : { key: character, code: "", keyCode: 0, text: character },
        ),
      );
    });
  }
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

  throw new Error(
    `Timed out waiting for ${what}: ${window.fixtureFailure ?? "no error"} | ${document.querySelector('footer[aria-label="Status bar"]')?.textContent ?? ""}`,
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

function lineText(root: ShadowRoot, line: number): string {
  return (root.querySelector(`[data-line="${String(line)}"]`)?.textContent ?? "").replace(
    /\n$/u,
    "",
  );
}

function marked(name: string): readonly string[] {
  return [...(CSS.highlights.get(name) ?? [])].map((range) => {
    const text = range.startContainer.textContent ?? "";

    return text.slice(range.startOffset, range.endOffset);
  });
}

export async function run(): Promise<string> {
  applyDisplayMode("dark");
  applyAppearance(deviceSettings);
  ensureHighlighterPreloaded(["tsx"]);

  const requests: string[] = [];
  const commands: unknown[] = [];

  const view = mountCode({
    connection: stubConnection(requests, commands),
    folder: FOLDER,
    initialTab: { kind: "file", path: PATH },
    flex: true,
  });

  try {
    view.render();

    const shadow = await until(editorRoot, "the editor");

    await until(() => lineText(shadow, 3) === "const view = <div>hi</div>;", "the text");
    await pause(200);

    for (let step = 0; step < 5; step += 1) await press("ArrowRight");
    await until(() => marked("nyte-symbol-write").length === 2, "the symbol's writes");
    const writes = marked("nyte-symbol-write");
    const reads = marked("nyte-symbol-read");

    for (let step = 0; step < 46; step += 1) await press("ArrowRight");
    await until(() => requests.includes("textDocument/linkedEditingRange"), "linked ranges");
    await pause(100);
    const highlightsAfterMove = marked("nyte-symbol-write").length;

    await type("x");
    await until(() => lineText(shadow, 3).includes("</divx>"), "the closing tag to follow");
    const linked = lineText(shadow, 3);

    for (let step = 0; step < 12; step += 1) await press("ArrowRight");
    await press(" ", 2);
    await until(
      () => document.querySelector('[role="listbox"][aria-label="Suggestions"]'),
      "the completions",
    );
    await press("Enter");
    await until(() => lineText(shadow, 4) === "pick(a, b)", "the snippet");
    const placeholders = await until(
      () => marked("nyte-snippet-placeholder").length > 0 && marked("nyte-snippet-placeholder"),
      "the placeholders",
    );

    await type("1");
    await press("Tab");
    await type("2");
    await press("Tab");
    await type(";");
    await until(() => lineText(shadow, 4) === "pick(1, 2);", "the walked snippet");
    const snippet = lineText(shadow, 4);
    const placeholdersAfter = marked("nyte-snippet-placeholder").length;

    await type("\npick(");
    const hints = await until(
      () => document.querySelector('[aria-label="Parameter hints"]'),
      "the parameter hints",
    );
    const activeFirst = hints.querySelector("code span")?.textContent;
    const count = hints.textContent.includes("2/2");

    await type("x,");
    await until(
      () =>
        document.querySelector('[aria-label="Parameter hints"] code span')?.textContent ===
        "b: boolean",
      "the second parameter",
    );
    await press("ArrowUp");
    const cycled = document.querySelector('[aria-label="Parameter hints"] code')?.textContent;

    await press("Escape");
    await until(
      () => document.querySelector('[aria-label="Parameter hints"]') === null,
      "the hints to close",
    );

    await press(".", 2);
    const extract = await until(
      () =>
        [...document.querySelectorAll('[role="menuitem"]')].find(
          (item) => item.textContent === "Extract to function",
        ),
      "the code actions",
    );

    const offered = [...document.querySelectorAll('[role="menuitem"]')].map(
      (item) => item.textContent,
    );

    if (extract instanceof HTMLElement) extract.click();
    await until(() => requests.includes("workspace/executeCommand"), "the refactor's command");
    const refactor = requests.slice(requests.indexOf("textDocument/codeAction"));

    const hoverCard = (): Element | null =>
      document.querySelector('[aria-label="Hover documentation"]');
    const word = await until(
      () =>
        [...shadow.querySelectorAll('[data-line="1"] span')].find(
          (token) => token.textContent.trim() === "count",
        ),
      "the word to hover",
    );
    const wordBox = word.getBoundingClientRect();

    moveMouse(wordBox.x + wordBox.width / 2, wordBox.y + wordBox.height / 2);
    const cardBox = (await until(hoverCard, "the hover card")).getBoundingClientRect();

    moveMouse(cardBox.x + cardBox.width / 2, cardBox.y + cardBox.height / 2);
    await pause(600);
    const staysUnderPointer = hoverCard() !== null;

    moveMouse(cardBox.right + 200, cardBox.bottom + 200);
    await until(() => hoverCard() === null, "the hover card to close");

    return JSON.stringify({
      staysUnderPointer,
      offered,
      refactor,
      commands,
      writes,
      reads,
      highlightsAfterMove,
      linked,
      placeholders,
      snippet,
      placeholdersAfter,
      activeFirst,
      count,
      cycled,
      call: lineText(shadow, 5),
    });
  } finally {
    view.unmount();
  }
}
