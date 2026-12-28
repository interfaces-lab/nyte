import type { Connection } from "@nyte-ai/sdk/connect";
import { applyDisplayMode } from "@nyte-ai/ui/appearance";
import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import "../theme/tokens.stylex.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { WorkspaceFileEditor } from "./file-editor.tsx";
import { fileActions, useFileTabs } from "./file-store.ts";

declare global {
  interface Window {
    readonly rendererKey: (payload: string) => void;
    readonly fixtureFailure?: string;
  }
}

const VIEW = "/tmp/nyte-file-editor-folding-test";
const FILE = `${VIEW}/src/total.ts`;

const TEXT = [
  "export function total(groups: readonly number[][]) {",
  "  let sum = 0;",
  "  for (const group of groups) {",
  "    for (const size of group) {",
  "      sum += size;",
  "    }",
  "  }",
  "  return sum;",
  "}",
  "",
].join("\n");

const RANGES = [
  { startLine: 0, endLine: 8, endCharacter: 1 },
  { startLine: 2, endLine: 6, endCharacter: 3 },
  { startLine: 3, endLine: 5, endCharacter: 5 },
];

function stubConnection(): Connection {
  const open = { kind: "open" as const, server: { version: "0.4.0", api: 1 }, fit: "fits" };
  const stub = {
    state: { get: () => open, subscribe: (): (() => void) => () => {} },
    wake: () => {},
    close: () => {},
    supports: () => true,
    call: (method: string, params: Record<string, unknown>): Promise<unknown> => {
      if (method === "language.request") {
        return Promise.resolve({
          result: params["method"] === "textDocument/foldingRange" ? RANGES : null,
        });
      }

      return method === "language.status"
        ? Promise.resolve({ servers: [] })
        : new Promise(() => undefined);
    },
    async *watch(method: string, _params: unknown, options?: { readonly signal?: AbortSignal }) {
      if (method === "documents.open") yield { text: TEXT, version: 1, disk: "present" };
      await new Promise<void>((resolve) => {
        if (options?.signal?.aborted === true) resolve();
        else options?.signal?.addEventListener("abort", () => resolve(), { once: true });
      });
    },
  };

  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- a stub of the document and language calls the main window's editor makes
  return stub as unknown as Connection;
}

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

function shownLines(root: ShadowRoot): number[] {
  return [...root.querySelectorAll<HTMLElement>("[data-line]")].map((row) =>
    Number(row.dataset["line"]),
  );
}

function Shown(input: { readonly connection: Connection }): ReactElement | null {
  const file = useFileTabs(VIEW).tabs[0];

  return file === undefined ? null : (
    <WorkspaceFileEditor
      connection={input.connection}
      viewKey={VIEW}
      file={file}
      active
      visible
      onGoToLine={() => undefined}
    />
  );
}

export async function run(): Promise<string> {
  window.nyteShell = { ...getShellBridge(), platform: "darwin" };
  applyDisplayMode("dark");
  const host = document.createElement("div");

  host.style.cssText = "width:100vw;height:100vh;display:flex;flex-direction:column;";
  document.body.append(host);
  const root = createRoot(host);

  fileActions.open(VIEW, { path: FILE });
  root.render(
    <TooltipProvider>
      <Shown connection={stubConnection()} />
    </TooltipProvider>,
  );

  try {
    const shadow = await until(editorRoot, "the editor");
    const control = (line: number) =>
      document.querySelector<HTMLButtonElement>(`[slot="nyte-fold-${String(line)}"] button`);

    await until(() => control(3), "the fold controls");
    control(3)?.click();
    await until(() => !shownLines(shadow).includes(4), "lines 4 to 6 to hide");
    const folded = shownLines(shadow);

    await send({ key: "f", code: "KeyF", keyCode: 70, modifiers: 4 });
    const field = await until(
      () => document.querySelector<HTMLInputElement>('input[placeholder="Find"]'),
      "the find field",
    );

    await until(() => document.activeElement === field, "the find field to take focus");
    await type("sum +=");
    await until(() => shownLines(shadow).includes(5), "the match to open the fold");

    return JSON.stringify({ folded, opened: shownLines(shadow) });
  } finally {
    root.unmount();
    host.remove();
  }
}
