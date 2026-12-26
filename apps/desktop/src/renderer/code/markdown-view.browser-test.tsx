import type { Connection } from "@nyte-ai/sdk/connect";
import type { Events } from "@nyte-ai/sdk/server";
import { applyDisplayMode } from "@nyte-ai/ui/appearance";
import "../theme/tokens.stylex.ts";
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

const FOLDER = "/tmp/nyte-markdown-view-test";
const PATH = "notes.md";
const TEXT = "# Notes\n\nOne\n\n- a\n\n1. first\n\n- [ ] task\n";
const REST = TEXT.slice("# Notes\n\nOne\n".length);

interface Position {
  readonly line: number;
  readonly character: number;
}

interface Change {
  readonly range: { readonly start: Position; readonly end: Position };
  readonly text: string;
}

function offset(text: string, position: Position): number {
  let at = 0;

  for (let line = 0; line < position.line; line += 1) at = text.indexOf("\n", at) + 1;

  return at + position.character;
}

interface Server {
  text: string;
  changes: number;
  fromOtherWindow?: (text: string) => void;
}

function stubConnection(server: Server): Connection {
  let version = 1;
  const others = Promise.withResolvers<Events<"documents.open">>();

  server.fromOtherWindow = (text) => {
    server.text = text;
    version += 1;
    others.resolve({ version, text, disk: "present", dirty: true });
  };
  const open = { kind: "open" as const, server: { version: "0.4.0", api: 1 }, fit: "fits" };
  const stub = {
    state: { get: () => open, subscribe: (): (() => void) => () => {} },
    wake: () => {},
    close: () => {},
    supports: () => true,
    call: (method: string, params: Record<string, unknown>): Promise<unknown> => {
      switch (method) {
        case "documents.read":
          return Promise.resolve({ text: server.text, version });
        case "documents.change": {
          // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the changes a document sends
          for (const change of params["changes"] as readonly Change[]) {
            server.text =
              server.text.slice(0, offset(server.text, change.range.start)) +
              change.text +
              server.text.slice(offset(server.text, change.range.end));
          }
          server.changes += 1;
          version += 1;

          return Promise.resolve({ version });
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
        yield await others.promise;
      } else if (method === "files.watch") {
        yield { cursor: "1", root: FOLDER, files: [PATH], ignored: [] };
      } else if (method === "git.watch") yield { files: [] };
      else if (method === "language.diagnostics") yield { diagnostics: [] };
      else if (method === "review.watch") yield { files: [] };

      await aborted;
    },
  };

  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- a stub of the workspace and document calls App makes
  return stub as unknown as Connection;
}

const KEYS: Readonly<Record<string, { readonly code: string; readonly keyCode: number }>> = {
  ArrowDown: { code: "ArrowDown", keyCode: 40 },
  ArrowUp: { code: "ArrowUp", keyCode: 38 },
  v: { code: "KeyV", keyCode: 86 },
  f: { code: "KeyF", keyCode: 70 },
  Escape: { code: "Escape", keyCode: 27 },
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

function prose(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[contenteditable='true'][aria-label='notes.md']");
}

function paragraphWrap(): string {
  const paragraph = prose()?.querySelector("p");

  return paragraph ? getComputedStyle(paragraph).getPropertyValue("text-wrap-style") : "";
}

export async function run(): Promise<string> {
  applyDisplayMode("dark");
  applyAppearance(deviceSettings);
  ensureHighlighterPreloaded(["markdown"]);

  const server: Server = { text: TEXT, changes: 0 };
  const mac = navigator.userAgent.includes("Mac");

  window.nyteShell = { ...getShellBridge(), platform: mac ? "darwin" : "linux" };

  const view = mountCode({
    connection: stubConnection(server),
    folder: FOLDER,
    initialTab: { kind: "file", path: PATH },
  });

  try {
    view.render();

    const heading = await until(() => prose()?.querySelector("h1"), "the document");
    await until(() => document.activeElement === prose(), "the document to take focus");

    const paragraph = await until(() => prose()?.querySelector("p"), "the paragraph");
    const selection = window.getSelection();
    const range = document.createRange();

    range.selectNodeContents(paragraph);
    range.collapse(false);
    selection?.removeAllRanges();
    selection?.addRange(range);
    await type(" two");
    await until(
      () => server.text === `# Notes\n\nOne two\n${REST}`,
      "the document's edit on the server",
    );

    const wrapWhileTyping = paragraphWrap();

    server.fromOtherWindow?.(`# Notes\n\nOne two\n\nBelow\n${REST}`);
    await until(() => prose()?.textContent.includes("Below"), "the other window's change");
    await type("!");
    await until(
      () => server.text === `# Notes\n\nOne two!\n\nBelow\n${REST}`,
      "typing on after another window's change",
    );

    await press("ArrowUp");
    await until(() => paragraphWrap() === "pretty", "the paragraph to settle");

    const markers = [...(prose()?.querySelectorAll("li") ?? [])].map((item) => [
      getComputedStyle(item).listStyleType,
      getComputedStyle(item, "::before").content,
    ]);

    await press("v", mac ? 12 : 10);
    const shadow = await until(editorRoot, "the source");

    await until(() => lineText(shadow, 3) === "One two!", "the document's edit in the source");

    await until(() => editorRoot()?.activeElement !== null, "the source to take focus");
    await pause(100);
    await press("ArrowDown");
    await press("ArrowDown");
    await type("Zero ");
    await until(() => lineText(shadow, 3) === "Zero One two!", "the source's edit");
    const edited = `# Notes\n\nZero One two!\n\nBelow\n${REST}`;

    await until(() => server.text === edited, "the source's edit on the server");

    await press("f", mac ? 4 : 2);
    const find = await until(
      () => document.querySelector<HTMLInputElement>("input[aria-label='Find in file']"),
      "the find bar",
    );

    await until(() => document.activeElement === find, "the find bar to take focus");
    await type("two");
    const found = find.value;

    await press("Escape");

    document.querySelector<HTMLElement>("[aria-label='File options']")?.click();
    const showSource = await until(
      () => document.querySelector<HTMLElement>("[role='menuitemcheckbox']"),
      "Show Source",
    );

    showSource.click();
    await until(
      () => prose()?.textContent.includes("Zero One two"),
      "the source's edit in the document",
    );
    const sourceGone = editorRoot() === null;

    return JSON.stringify({
      heading: heading.textContent,
      wrapWhileTyping,
      markers,
      found,
      sourceGone,
      server: server.text,
    });
  } finally {
    view.unmount();
  }
}
