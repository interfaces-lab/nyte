import type { Connection } from "@nyte-ai/sdk/connect";
import type { Events } from "@nyte-ai/sdk/server";
import { applyDisplayMode } from "@nyte-ai/ui/appearance";
import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import { createRoot } from "react-dom/client";
import "../theme/tokens.stylex.ts";
import { App } from "./app.tsx";
import { ensureHighlighterPreloaded } from "./app-commands.ts";
import { applyAppearance } from "./appearance.ts";
import { deviceSettings } from "./settings/device.ts";

declare global {
  interface Window {
    readonly rendererKey: (payload: string) => void;
    readonly fixtureFailure?: string;
  }
}

const FOLDER = "/nyte-code-engine-test";
const PATH = "packages/sdk/src/server/extensions.ts";
const LAST = 34;
const TEXT = `export function extensionHost(): number {
  return 1;
}
export const made = extensionHost();
${"\n".repeat(LAST - 5)}const again = extensionHost();
`;

const REFERENCES = [
  {
    path: "packages/agent/src/main.ts",
    line: 72,
    column: 22,
    text: "const extensions = extensionHost([",
  },
  {
    path: PATH,
    line: 1,
    column: 17,
    text: "export function extensionHost(): number {",
    declaration: true,
  },
  { path: PATH, line: 4, column: 21, text: "export const made = extensionHost();" },
];

const DIRECT = [
  { path: PATH, range: { start: { line: 0, character: 16 }, end: { line: 0, character: 29 } } },
  { path: PATH, range: { start: { line: 3, character: 20 }, end: { line: 3, character: 33 } } },
].map(({ path, range }) => ({ uri: `file://${FOLDER}/${path}`, range }));

const PARTIAL = {
  state: "partial",
  provider: "typescript",
  checked: "3 files mention extensionHost",
  unchecked: [{ what: "apps/web/public/twin.js", why: "over 512 KiB" }],
};

const RENAME_ID = "3f2a9c0d1b7e4a55";

const CHECK_MS = 1200;

const ANSWER_REFERENCES = "answer-references";

const FINDING = {
  path: PATH,
  line: 4,
  column: 14,
  text: "export const made = extensionHost();",
  severity: "warning",
  code: "6133",
  source: "typescript",
  message: "'made' is declared but its value is never read.",
};

const span = (line: number, start: number, end: number) => ({
  start: { line, character: start },
  end: { line, character: end },
});

interface Recorded {
  readonly code: { readonly method: string; readonly params: unknown }[];
  readonly language: string[];
}

function languageResult(method: string, params: unknown): unknown {
  switch (method) {
    case "textDocument/prepareRename":
      return { range: span(0, 16, 29), placeholder: "extensionHost" };
    case "textDocument/documentSymbol":
      return [
        {
          name: "extensionHost",
          kind: 12,
          range: { start: span(0, 0, 0).start, end: span(2, 1, 1).end },
          selectionRange: span(0, 16, 29),
        },
        { name: "made", kind: 14, range: span(3, 13, 35), selectionRange: span(3, 13, 17) },
      ];
    case "textDocument/references":
      return JSON.stringify(params).includes('"line":3,') ? [] : DIRECT;
    default:
      return null;
  }
}

function answer(
  method: string,
  params: Record<string, unknown>,
  apply: () => void,
): Record<string, unknown> {
  switch (method) {
    case "code.references":
      return params["line"] === 4
        ? {
            references: [],
            answer: {
              state: "unavailable",
              provider: "typescript",
              reason: "typescript has no referencesProvider",
            },
          }
        : { references: REFERENCES, answer: PARTIAL };
    case "code.rename": {
      const confirmed = params["expect"] === RENAME_ID && params["partial"] === true;

      if (confirmed) apply();

      return {
        changes: [
          { path: "packages/agent/src/main.ts", edits: 1 },
          { path: PATH, edits: 2 },
        ],
        applied: confirmed,
        id: RENAME_ID,
        answer: PARTIAL,
      };
    }
    case "code.check":
      return {
        diagnostics: [FINDING],
        counts: { errors: 0, warnings: 1, information: 0, hints: 0 },
        checkers: [{ name: "typescript", files: 1 }],
        answer: {
          state: "partial",
          checked: "1 file",
          unchecked: [{ what: "notes.rs", why: "rust-analyzer has no diagnosticProvider" }],
        },
      };
    default:
      return {};
  }
}

function stubConnection(recorded: Recorded): Connection {
  let version = 1;
  const pending: ((event: Events<"documents.open">) => void)[] = [];
  const queued: Events<"documents.open">[] = [];
  const emit = (event: Events<"documents.open">): void => {
    const waiting = pending.shift();

    if (waiting === undefined) queued.push(event);
    else waiting(event);
  };
  const applyRename = (): void => {
    emit({
      version: version + 1,
      from: version,
      origin: "language",
      edits: [
        { range: span(3, 20, 33), text: "host" },
        { range: span(0, 16, 29), text: "host" },
      ],
      disk: "present",
      dirty: true,
    });
    version += 1;
  };
  const open = { kind: "open" as const, server: { version: "0.4.0", api: 1 }, fit: "fits" };
  const stub = {
    state: { get: () => open, subscribe: (): (() => void) => () => {} },
    wake: () => {},
    close: () => {},
    supports: () => true,
    call: (method: string, params: Record<string, unknown>): Promise<unknown> => {
      if (method.startsWith("code.")) {
        recorded.code.push({ method, params });
        const answered = answer(method, params, applyRename);

        return new Promise((resolve) => {
          if (method === "code.check") setTimeout(() => resolve(answered), CHECK_MS);
          else if (method === "code.references") {
            document.addEventListener(ANSWER_REFERENCES, () => resolve(answered), { once: true });
          } else resolve(answered);
        });
      }
      switch (method) {
        case "documents.read":
          return Promise.resolve({ text: TEXT, version });
        case "documents.change":
          version += 1;

          return Promise.resolve({ version });
        case "language.request": {
          const lsp = String(params["method"]);

          recorded.language.push(lsp);

          return Promise.resolve({
            result: languageResult(lsp, params["params"]),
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
      const aborted = new Promise<void>((resolve) => {
        if (options?.signal?.aborted === true) resolve();
        else options?.signal?.addEventListener("abort", () => resolve(), { once: true });
      });

      if (method === "documents.open") {
        yield { text: TEXT, version: 1, disk: "present" };
        while (options?.signal?.aborted !== true) {
          const next =
            queued.shift() ??
            (await Promise.race([
              new Promise<Events<"documents.open">>((resolve) => pending.push(resolve)),
              aborted.then(() => undefined),
            ]));

          if (next === undefined) return;
          yield next;
        }
      } else if (method === "files.watch") {
        yield { cursor: "1", root: FOLDER, files: [PATH], ignored: [] };
      } else if (method === "git.watch") {
        yield { files: [] };
      } else if (method === "language.diagnostics") {
        yield {
          diagnostics: [
            {
              range: span(3, 13, 17),
              severity: 2,
              code: 6133,
              source: "typescript",
              message: FINDING.message,
            },
          ],
        };
      } else if (method === "review.watch") {
        yield { files: [] };
      }

      await aborted;
    },
  };

  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- a stub of the workspace, document, language and code calls App makes
  return stub as unknown as Connection;
}

const KEYS: Readonly<Record<string, { readonly code: string; readonly keyCode: number }>> = {
  ArrowRight: { code: "ArrowRight", keyCode: 39 },
  ArrowDown: { code: "ArrowDown", keyCode: 40 },
  ArrowUp: { code: "ArrowUp", keyCode: 38 },
  Escape: { code: "Escape", keyCode: 27 },
  F12: { code: "F12", keyCode: 123 },
  m: { code: "KeyM", keyCode: 77 },
  Enter: { code: "Enter", keyCode: 13 },
  F2: { code: "F2", keyCode: 113 },
  z: { code: "KeyZ", keyCode: 90 },
};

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

function texts(selector: string): string[] {
  return [...document.querySelectorAll(selector)].map((found) => found.textContent);
}

function labels(selector: string): string[] {
  return [...document.querySelectorAll(selector)].map(
    (found) => found.getAttribute("aria-label") ?? "",
  );
}

async function references() {
  const items = (): HTMLElement[] => [
    ...document.querySelectorAll<HTMLElement>('[role="menuitem"]'),
  ];
  const rows = (): string[] => items().map((item) => item.textContent);
  const place = () => ({
    row: document.activeElement?.textContent,
    highlighted: document.activeElement?.hasAttribute("data-highlighted"),
    top: document.activeElement?.getBoundingClientRect().top,
  });

  await press("F12", 8);
  await until(() => rows()[1]?.startsWith("export"), "the references the language server knows");
  await until(
    () => document.querySelector('[role="menu"]')?.contains(document.activeElement),
    "the list to take focus",
  );
  await press("ArrowDown");
  await until(() => document.activeElement === items()[0], "the first row");
  await press("ArrowDown");
  await until(() => document.activeElement === items()[1], "the second row");
  const before = place();
  const first = { rows: rows(), says: texts('[role="menu"] [role="status"]') };

  document.dispatchEvent(new Event(ANSWER_REFERENCES));
  await until(() => rows().length === 3, "the reference in another package");
  await pause(100);
  const after = place();
  const found = {
    first,
    title: texts('[data-slot="menu-group-label"]'),
    rows: rows(),
    note: texts('[role="menu"] [role="note"]'),
    selected: { row: after.row, highlighted: after.highlighted, moved: before.top !== after.top },
  };

  await press("Escape");
  await until(() => document.querySelector('[role="menu"]') === null, "the references to close");

  return found;
}

export async function run(): Promise<string> {
  applyDisplayMode("dark");
  applyAppearance(deviceSettings);
  ensureHighlighterPreloaded(["typescript"]);

  const recorded: Recorded = { code: [], language: [] };
  const host = document.createElement("div");
  const primary = navigator.userAgent.includes("Mac") ? 4 : 2;
  const asked = (method: string): unknown[] =>
    recorded.code.filter((call) => call.method === method).map((call) => call.params);

  host.style.cssText = "width:100vw;height:100vh;";
  document.body.append(host);
  const root = createRoot(host);

  try {
    root.render(
      <TooltipProvider>
        <App
          connection={stubConnection(recorded)}
          folder={FOLDER}
          settings={deviceSettings}
          initialTab={{ kind: "file", path: PATH }}
        />
      </TooltipProvider>,
    );

    const shadow = await until(editorRoot, "the editor");

    await until(
      () => lineText(shadow, 1) === "export function extensionHost(): number {",
      "the text",
    );
    await until(
      () => document.querySelector('[aria-label="File structure"] [aria-label^="made"]'),
      "the outline",
    );
    const outline = labels('[aria-label="File structure"] button[aria-label]');

    await pause(200);
    for (let step = 0; step < 18; step += 1) await press("ArrowRight");
    const below = await references();

    for (let step = 0; step < 3; step += 1) await press("ArrowDown");
    await press("F12", 8);
    await until(() => asked("code.references").length === 2, "the full search");
    document.dispatchEvent(new Event(ANSWER_REFERENCES));
    const refused = await until(
      () =>
        [...document.querySelectorAll('[role="status"], [role="alert"], [role="dialog"]')].find(
          (found) => found.textContent.includes("Cannot find references"),
        ),
      "the references that are unavailable",
    );
    const unavailable = refused.textContent;

    await press("Escape");
    for (let step = 4; step < LAST; step += 1) await press("ArrowDown");
    await until(() => {
      const last = shadow.querySelector(`[data-line="${String(LAST)}"]`)?.getBoundingClientRect();

      return last !== undefined && last.height > 0 && last.bottom < window.innerHeight;
    }, "the last line to scroll into view");
    await pause(100);
    const above = await references();

    for (let step = 4; step < LAST; step += 1) await press("ArrowUp");
    for (let step = 0; step < 3; step += 1) await press("ArrowUp");
    await press("F2");
    const field = await until(
      () => document.querySelector('[aria-label="New symbol name"]'),
      "the rename field",
    );

    await until(() => document.activeElement === field, "the rename field to take focus");
    await type("host");
    await press("Enter");
    const note = await until(
      () => document.querySelector('[aria-label="Rename symbol"] [role="note"]'),
      "what the rename would not reach",
    );
    const partial = {
      note: note.textContent,
      actions: texts('[aria-label="Rename symbol"] button'),
      text: lineText(shadow, 1),
      asked: asked("code.rename"),
    };

    await press("Enter");
    await until(
      () => lineText(shadow, 1) === "export function host(): number {",
      "the renamed declaration",
    );
    const renamed = {
      lines: [lineText(shadow, 1), lineText(shadow, 4)],
      asked: asked("code.rename"),
    };

    await press("z", primary);
    await until(
      () => lineText(shadow, 1) === "export function extensionHost(): number {",
      "the undone rename",
    );
    await pause(100);
    const undone = [lineText(shadow, 1), lineText(shadow, 4)];

    await press("m", primary + 8);
    const section = await until(
      () => document.querySelector('[aria-label="Problems"]'),
      "the Problems panel",
    );
    const opened = {
      rows: labels('[aria-label="Problems"] button[aria-label^="warning"]'),
      status: texts('[aria-label="Problems"] [role="status"]'),
    };
    const waiting = await until(
      () => section.querySelector('[role="status"]'),
      "the panel to say it is checking",
    );
    const checking = {
      status: waiting.textContent,
      rows: labels('[aria-label="Problems"] button[aria-label^="warning"]'),
    };

    await until(
      () => document.querySelector('[aria-label="Problems"] [role="note"]'),
      "the problems the check finds",
    );
    const problems = {
      opened,
      checking,
      status: texts('[aria-label="Problems"] [role="status"]'),
      rows: labels('[aria-label="Problems"] button[aria-label^="warning"]'),
      note: texts('[aria-label="Problems"] [role="note"]'),
      asked: asked("code.check"),
    };

    return JSON.stringify({
      outline,
      engine: [...new Set(recorded.code.map((call) => call.method))],
      references: { below, above },
      referencesAsked: asked("code.references"),
      unavailable,
      partial,
      renamed,
      undone,
      problems,
      language: [...new Set(recorded.language)].filter(
        (method) =>
          method === "textDocument/references" ||
          method === "textDocument/rename" ||
          method === "textDocument/documentSymbol",
      ),
    });
  } finally {
    root.unmount();
    host.remove();
  }
}
