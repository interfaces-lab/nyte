import type { Connection } from "@nyte-ai/sdk/connect";
import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import { createRoot } from "react-dom/client";
import "../theme/tokens.stylex.ts";
import { focusedElement } from "../lib/focus-owner.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { App } from "./app.tsx";
import type { HostBridge } from "./app.tsx";
import { chatDocks } from "./chat-dock-state.ts";
import { deviceSettings } from "./settings/device.ts";

const FOLDER = "/tmp/nyte-code-window-test";
const FILES = [
  ...["a", "b", "c", "d", "e", "f", "g"].map((name) => `src/module-${name}.ts`),
  "README.md",
];

function stubConnection(): Connection {
  const changed = new Map<string, (event: unknown) => void>();
  const open = { kind: "open" as const, server: { version: "0.4.0", api: 1 }, fit: "fits" };
  const stub = {
    state: { get: () => open, subscribe: (): (() => void) => () => {} },
    retry: { get: () => undefined, subscribe: (): (() => void) => () => {} },
    wake: () => {},
    close: () => {},
    supports: () => true,
    call: (
      method: string,
      params: { readonly path?: string; readonly version?: number; readonly origin?: string },
    ): Promise<unknown> => {
      switch (method) {
        case "documents.change": {
          const { path = "", version: from = 1, origin } = params;
          const version = from + 1;

          changed.get(path)?.({ from, version, origin, dirty: true, disk: "d" });

          return Promise.resolve({ version });
        }
        case "language.symbols":
          return Promise.resolve({ symbols: [] });
        case "language.status":
          return Promise.resolve({ servers: [] });
        case "terminals.start":
          return Promise.resolve({ cursor: 1 });
        default:
          return new Promise(() => undefined);
      }
    },
    async *watch(
      method: string,
      params: { readonly path?: string },
      options?: { readonly signal?: AbortSignal },
    ) {
      if (method === "files.watch") {
        yield { cursor: "1", root: FOLDER, files: FILES, ignored: [] };
      } else if (method === "git.watch" || method === "review.watch") {
        yield { files: [] };
      } else if (method === "documents.open") {
        yield { version: 1, text: `const value = 1;\n// ${params.path ?? ""}\n`, disk: "d" };
        yield await new Promise((resolve) => changed.set(params.path ?? "", resolve));
      }

      await new Promise<void>((resolve) => {
        if (options?.signal?.aborted === true) resolve();
        else options?.signal?.addEventListener("abort", () => resolve(), { once: true });
      });
    },
  };

  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- a stub of the workspace, document and terminal calls App makes
  return stub as unknown as Connection;
}

const nextFrame = (): Promise<void> =>
  new Promise((resolve) => {
    requestAnimationFrame(() => resolve());
  });

async function until<Value>(
  read: () => Value | undefined | null | false,
  what: string,
): Promise<Value> {
  for (let frame = 0; frame < 600; frame += 1) {
    const value = read();

    if (value !== undefined && value !== null && value !== false) return value;
    await nextFrame();
  }

  const panes = all("[data-nyte-pane]").map((pane) => pane.getAttribute("aria-label"));

  throw new Error(
    `Timed out waiting for ${what}, with the focus on ${focusedElement()?.tagName ?? "nothing"} ${focusName()} and the panes ${panes.join(", ")}: ${String(all("main")[0]?.getBoundingClientRect().width)}`,
  );
}

function focusName(): string {
  const focused = focusedElement();

  return focused?.getAttribute("aria-label") ?? focused?.tagName ?? "nothing";
}

const inText = (): boolean => {
  const focused = focusedElement();

  return focused instanceof HTMLElement && focused.isContentEditable;
};

const inTerminal = (): boolean => focusName() === "Terminal input";

const press = (init: KeyboardEventInit): void => {
  focusedElement()?.dispatchEvent(
    new KeyboardEvent("keydown", { bubbles: true, cancelable: true, composed: true, ...init }),
  );
};

const all = (selector: string): HTMLElement[] => [
  ...document.querySelectorAll<HTMLElement>(selector),
];

const tabNames = (): string[] =>
  all('[role="tab"]').map((tab) => tab.getAttribute("aria-label") ?? "");

function mount(width: number) {
  const element = document.createElement("div");
  let command: (name: string) => void = () => undefined;
  let openFile: ((path: string) => void) | undefined;
  const host: HostBridge = {
    openFolder: () => Promise.resolve(),
    onCommand: (listener) => {
      command = listener;

      return () => undefined;
    },
    onOpenFile: (listener) => {
      openFile = listener;

      return () => undefined;
    },
  };

  element.style.cssText = `width:${String(width)}px;height:700px;`;
  document.body.append(element);
  const root = createRoot(element);

  root.render(
    <TooltipProvider>
      <App connection={stubConnection()} folder={FOLDER} settings={deviceSettings} host={host} />
    </TooltipProvider>,
  );

  return {
    element,
    command: (name: string) => command(name),
    open: async (path: string): Promise<void> => {
      (await until(() => openFile, "the window"))(path);
      await until(() => tabNames().some((name) => name.startsWith(path)), `a tab for ${path}`);
    },
    close: () => {
      root.unmount();
      element.remove();
    },
  };
}

function strike(key: {
  readonly key: string;
  readonly code: string;
  readonly keyCode: number;
  readonly modifiers: number;
  readonly text?: string;
}): Promise<unknown> {
  return new Promise((resolve) => {
    document.addEventListener("renderer-key-pressed", resolve, { once: true });
    window.rendererKey(JSON.stringify(key));
  });
}

const COMMAND = 4;

async function placesFromTheText() {
  const view = mount(1000);
  const front = (): string | null | undefined =>
    all('[role="tab"][aria-selected="true"]')[0]?.getAttribute("aria-label");

  await view.open("src/module-a.ts");
  await until(inText, "the caret in the first file");
  await view.open("src/module-b.ts");
  await until(() => front() === "src/module-b.ts" && inText(), "the caret in the second file");
  await strike({ key: "[", code: "BracketLeft", keyCode: 219, modifiers: COMMAND });
  await until(() => front() === "src/module-a.ts" && inText(), "the first file after ⌘[");
  await strike({ key: "]", code: "BracketRight", keyCode: 221, modifiers: COMMAND });
  await until(() => front() === "src/module-b.ts" && inText(), "the second file after ⌘]");
  if (tabNames().some((name) => name.includes("unsaved"))) throw new Error("⌘[ or ⌘] indented");
  view.close();
}

async function focusMoves() {
  const view = mount(1000);

  await view.open("src/module-a.ts");
  await view.open("src/module-b.ts");
  await until(inText, "the caret in a file");
  view.command("close-tab");
  await until(() => tabNames().length === 1 && inText(), "the caret in the next file");

  view.command("toggle-terminal");
  await until(inTerminal, "the terminal's keys");
  press({ key: "F6" });
  await until(inText, "the caret after F6 in a terminal");
  press({ key: "F6" });
  await until(inTerminal, "the terminal after F6 in a file");
  view.command("toggle-terminal");
  await until(inText, "the caret after the terminal was hidden");

  view.command("split-right");
  await until(() => all("[data-nyte-pane]").length === 2 && inText(), "two panes");
  view.command("toggle-zoom");
  await until(() => all('[aria-label="Restore Pane"]').length > 0, "a maximized pane");
  await until(inText, "the caret in the maximized pane");
  press({ key: "Escape" });
  await until(() => all('[aria-label="Restore Pane"]').length === 0, "the panes after Escape");

  view.command("view-search");
  await until(() => focusName() === "Search files", "the search field");
  view.close();
}

async function tabRow() {
  const view = mount(1200);

  for (const path of FILES.slice(0, 7)) await view.open(path);
  await until(inText, "the caret in a file");
  const item = (path: string): HTMLElement => {
    const found = all(`[data-tab-key="file:${path}"]`)[0];

    if (found === undefined) throw new Error(`No tab for ${path}`);

    return found;
  };
  const front = item("src/module-g.ts");
  const width = front.getBoundingClientRect().width;

  await strike({ key: "x", code: "", keyCode: 0, modifiers: 0, text: "x" });
  await until(
    () => tabNames().some((name) => name.includes("unsaved changes")),
    "the tab to say that its text isn't saved",
  );
  const grew = front.getBoundingClientRect().width - width;

  view.element.style.width = "800px";
  await nextFrame();
  await nextFrame();
  await nextFrame();
  const strip = all("[data-editor-tabs]")[0];
  const cut =
    front.getBoundingClientRect().right - (strip?.getBoundingClientRect().right ?? Infinity);

  front.dispatchEvent(
    new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: 400 }),
  );
  await until(() => all('[role="menuitem"]').length > 0, "the tab's menu");
  const menu = all('[role="menuitem"]').map((each) => each.textContent);

  view.close();

  return { grew, cut, menu };
}

async function room() {
  const view = mount(1200);

  await view.open("src/module-a.ts");
  await view.open("src/module-b.ts");
  view.command("split-right");
  const panes = await until(() => {
    const found = all("[data-nyte-pane]");

    return found.length === 2 && found;
  }, "two panes");
  const resting = panes.find((pane) => pane.dataset["focused"] === undefined);
  const row = resting?.querySelector("[data-editor-tabs]")?.getBoundingClientRect().width ?? 0;
  const share = row / (resting?.getBoundingClientRect().width ?? Infinity);

  await view.open("README.md");
  await until(inText, "the caret in a document");
  const footer = all("footer")[0]?.textContent ?? "";

  view.close();

  return { share, place: footer.includes("Ln ") };
}

async function widths() {
  const first = mount(1200);
  const sash = await until(() => all('[aria-label="Resize sidebar"]')[0], "the sidebar's edge");

  sash.focus();
  for (let step = 0; step < 4; step += 1) {
    press({ key: "ArrowRight" });
    await nextFrame();
  }
  const wide = await until(() => {
    const width = all('aside[aria-label="Explorer"]')[0]?.getBoundingClientRect().width ?? 0;

    return width > 300 && width;
  }, "a wider sidebar");

  first.close();
  chatDocks.set({ [FOLDER]: { shown: true, width: 900, at: 1 } });
  sessionStorage.clear();
  const second = mount(800);

  await until(() => all('aside[aria-label="Chat"]')[0], "the chat dock");
  const kept = all('aside[aria-label="Explorer"]')[0]?.getBoundingClientRect().width ?? 0;
  const dock = all('aside[aria-label="Chat"]')[0]?.getBoundingClientRect().width ?? 0;

  second.close();

  return { wide, kept, dock };
}

export async function run(): Promise<string> {
  Object.assign(getShellBridge(), { platform: "darwin" });
  sessionStorage.clear();
  localStorage.clear();
  await placesFromTheText();
  sessionStorage.clear();
  await focusMoves();
  sessionStorage.clear();
  const tabs = await tabRow();
  const panes = await room();
  const sizes = await widths();

  localStorage.clear();

  return JSON.stringify({ ...tabs, ...panes, ...sizes });
}
