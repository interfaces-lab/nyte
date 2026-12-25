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

const FOLDER = "/tmp/nyte-language-edits-test";
const PATH = "src/view.tsx";
const URI = `file://${FOLDER}/${PATH}`;
const TEXT = "const view = ;\nlet count = 1;\ncount = count + 1;\n";

const span = (line: number, start: number, end: number) => ({
  start: { line, character: start },
  end: { line, character: end },
});

const RENAME = {
  changes: {
    [URI]: [
      { range: span(1, 4, 9), newText: "total" },
      { range: span(2, 0, 5), newText: "total" },
      { range: span(2, 8, 13), newText: "total" },
    ],
  },
};

function answer(method: string, params: unknown): unknown {
  switch (method) {
    case "textDocument/prepareRename":
      return { range: span(1, 4, 9), placeholder: "count" };
    case "textDocument/rename":
      return RENAME;
    case "textDocument/_vs_onAutoInsert":
      return JSON.stringify(params).includes('"_vs_position":{"line":0,"character":16}')
        ? { _vs_textEditFormat: 2, _vs_textEdit: { range: span(0, 16, 16), newText: "$0</p>" } }
        : null;
    default:
      return null;
  }
}

interface Recorded {
  readonly requests: string[];
  readonly autoInsert: unknown[];
  readonly prepareRename: unknown[];
  readonly applied: unknown[];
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
  const open = { kind: "open" as const, server: { version: "0.4.0", api: 1 }, fit: "fits" };
  const stub = {
    state: { get: () => open, subscribe: (): (() => void) => () => {} },
    wake: () => {},
    close: () => {},
    supports: (method: string) => !method.startsWith("code.") && method !== "language.rename",
    call: (method: string, params: Record<string, unknown>): Promise<unknown> => {
      switch (method) {
        case "documents.read":
          return Promise.resolve({ text: TEXT, version });
        case "documents.change":
          version += 1;

          return Promise.resolve({ version });
        case "language.request": {
          const lsp = String(params["method"]);

          recorded.requests.push(lsp);
          if (lsp === "textDocument/_vs_onAutoInsert") recorded.autoInsert.push(params["params"]);
          if (lsp === "textDocument/prepareRename") recorded.prepareRename.push(params["params"]);

          return Promise.resolve({ result: answer(lsp, params["params"]) });
        }
        case "language.apply": {
          recorded.applied.push(params["edit"]);
          const edits = RENAME.changes[URI].toReversed().map((edit) => ({
            range: edit.range,
            text: edit.newText,
          }));

          emit({
            version: version + 1,
            from: version,
            origin: "language",
            edits,
            disk: "present",
            dirty: true,
          });
          version += 1;

          return Promise.resolve({});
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
        yield { diagnostics: [] };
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
  ArrowRight: { code: "ArrowRight", keyCode: 39 },
  ArrowDown: { code: "ArrowDown", keyCode: 40 },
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

export async function run(): Promise<string> {
  applyDisplayMode("dark");
  applyAppearance(deviceSettings);
  ensureHighlighterPreloaded(["tsx"]);

  const recorded: Recorded = { requests: [], autoInsert: [], prepareRename: [], applied: [] };
  const host = document.createElement("div");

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

    await until(() => lineText(shadow, 1) === "const view = ;", "the text");
    await pause(200);

    for (let step = 0; step < 13; step += 1) await press("ArrowRight");
    await type("<p>");
    await until(() => lineText(shadow, 1) === "const view = <p></p>;", "the closing tag");
    await type("x");
    await until(() => lineText(shadow, 1) === "const view = <p>x</p>;", "the caret between tags");
    const closed = lineText(shadow, 1);

    await press("ArrowDown");
    await press("F2");
    const field = await until(
      () => document.querySelector('[aria-label="New symbol name"]'),
      "the rename field",
    );

    await until(() => document.activeElement === field, "the rename field to take focus");
    await type("total");
    await press("Enter");
    await until(() => lineText(shadow, 2) === "let total = 1;", "the renamed declaration");
    const renamed = [lineText(shadow, 2), lineText(shadow, 3)];

    await press("z", navigator.userAgent.includes("Mac") ? 4 : 2);
    await until(() => lineText(shadow, 2) === "let count = 1;", "the undone rename");
    await pause(100);
    const undone = [lineText(shadow, 1), lineText(shadow, 2), lineText(shadow, 3)];

    return JSON.stringify({
      closed,
      autoInsert: recorded.autoInsert,
      prepareRename: recorded.prepareRename,
      renamed,
      applied: recorded.applied,
      undone,
    });
  } finally {
    root.unmount();
    host.remove();
  }
}
