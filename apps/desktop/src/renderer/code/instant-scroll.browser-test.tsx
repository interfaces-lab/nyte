import type { Connection } from "@nyte-ai/sdk/connect";
import { applyDisplayMode } from "@nyte-ai/ui/appearance";
import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import { createRoot } from "react-dom/client";
import "../theme/global.css";
import "../theme/tokens.stylex.ts";
import { App } from "./app.tsx";
import { ensureHighlighterPreloaded } from "./app-commands.ts";
import { applyAppearance } from "./appearance.ts";
import { deviceSettings } from "./settings/device.ts";

declare global {
  interface Window {
    readonly rendererKey: (payload: string) => void;
  }
}

const FOLDER = "/tmp/nyte-scroll-test";

function makeTsFile(lines: number, tag: string): string {
  return Array.from(
    { length: lines },
    (_, index) =>
      `export function ${tag}Line${String(index + 1)}(value: number): number { return value + ${String(index)}; }`,
  ).join("\n");
}

const FILES: Readonly<Record<string, string>> = {
  "alpha.ts": makeTsFile(320, "alpha"),
  "beta.ts": makeTsFile(320, "beta"),
};

function readPathParam(params: unknown): string | undefined {
  if (typeof params !== "object" || params === null || !("path" in params)) return undefined;

  return typeof params.path === "string" ? params.path : undefined;
}

function stubConnection(): Connection {
  const openState = {
    kind: "open" as const,
    server: { version: "0.4.0", api: 1 },
    sameSchema: true,
  };
  const stub = {
    state: {
      get: () => openState,
      subscribe: (): (() => void) => () => {},
    },
    wake: () => {},
    close: () => {},
    call: (method: string, params: unknown): Promise<unknown> => {
      const path = readPathParam(params);
      const text = (path === undefined ? undefined : FILES[path]) ?? "";

      switch (method) {
        case "files.list":
          return Promise.resolve({ root: FOLDER, files: Object.keys(FILES), ignored: [] });
        case "documents.read":
          return Promise.resolve({
            text,
            version: 1,
            dirty: false,
            disk: "present",
            conflict: false,
          });
        case "git.status":
          return Promise.resolve({ repository: null, changes: [], files: [] });
        case "language.symbols":
          return Promise.resolve({ symbols: [] });
        case "language.tokens":
          return Promise.resolve({ types: [], modifiers: [], data: [] });
        case "language.status":
          return Promise.resolve({ status: "idle", servers: [] });
        default:
          return Promise.resolve({});
      }
    },
    async *watch(method: string, params: unknown, options?: { readonly signal?: AbortSignal }) {
      const path = readPathParam(params);
      const text = (path === undefined ? undefined : FILES[path]) ?? "";

      if (method === "documents.open") {
        yield { text, version: 1, dirty: false, disk: "present", conflict: false };
      } else if (method === "files.watch") {
        yield { folders: [] };
      } else if (method === "git.watch") {
        yield { repository: null, files: [] };
      } else if (method === "language.diagnostics") {
        yield { diagnostics: [] };
      }

      await new Promise<void>((resolve) => {
        if (options?.signal?.aborted === true) {
          resolve();

          return;
        }
        options?.signal?.addEventListener("abort", () => resolve(), { once: true });
      });
    },
  };

  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal stub for the workspace and document RPCs exercised by App.
  return stub as unknown as Connection;
}

function sendKey(payload: {
  readonly key: string;
  readonly code: string;
  readonly keyCode: number;
  readonly modifiers?: number;
  readonly text?: string;
}): Promise<void> {
  return new Promise((resolve) => {
    const done = (): void => {
      document.removeEventListener("renderer-key-pressed", done);
      resolve();
    };

    document.addEventListener("renderer-key-pressed", done);
    window.rendererKey(JSON.stringify(payload));
  });
}

const nextFrame = (): Promise<void> =>
  new Promise((resolve) => {
    requestAnimationFrame(() => resolve());
  });

const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

function deepActiveElement(root: Document | ShadowRoot = document): Element | null {
  let element = root.activeElement;

  while (element?.shadowRoot?.activeElement != null) {
    element = element.shadowRoot.activeElement;
  }

  return element;
}

function visibleScroller(): HTMLElement | null {
  for (const panel of document.querySelectorAll<HTMLElement>('[role="tabpanel"]')) {
    if (panel.hidden) continue;

    for (const candidate of panel.querySelectorAll<HTMLElement>("div")) {
      const style = getComputedStyle(candidate);

      if (
        (style.overflowY === "auto" || style.overflowY === "scroll") &&
        candidate.scrollHeight > candidate.clientHeight + 20
      ) {
        return candidate;
      }
    }
  }

  return null;
}

async function waitForScroller(): Promise<HTMLElement> {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const scroller = visibleScroller();

    if (scroller !== null) return scroller;
    await nextFrame();
  }
  throw new Error("Editor scroller never became scrollable");
}

export async function run(): Promise<string> {
  applyDisplayMode("dark");
  applyAppearance(deviceSettings);
  ensureHighlighterPreloaded(["typescript"]);

  const host = document.createElement("div");

  host.style.cssText = "width:100vw;height:100vh;display:flex;";
  document.body.append(host);
  const root = createRoot(host);

  try {
    root.render(
      <TooltipProvider>
        <App
          connection={stubConnection()}
          folder={FOLDER}
          home="/tmp"
          settings={deviceSettings}
          initialSidebarOpen={true}
        />
      </TooltipProvider>,
    );
    await wait(350);

    await sendKey({ key: "p", code: "KeyP", keyCode: 80, modifiers: 4 });
    await wait(160);
    await sendKey({ key: "Enter", code: "Enter", keyCode: 13 });
    await nextFrame();

    const backdrop = document.querySelector<HTMLElement>('[data-slot="command-backdrop"]');
    const backdropPointerEvents =
      backdrop === null ? "unmounted" : getComputedStyle(backdrop).pointerEvents;
    const scroller = await waitForScroller();
    const rect = scroller.getBoundingClientRect();
    const hitDuringFade = document.elementFromPoint(
      Math.round(rect.left + rect.width / 2),
      Math.round(rect.top + rect.height / 2),
    );
    const hitTagDuringFade = hitDuringFade?.tagName.toLowerCase() ?? "null";

    await wait(160);
    const activeRoleAfterCmdP = deepActiveElement()?.getAttribute("role") ?? null;
    const beforePageDown = scroller.scrollTop;

    await sendKey({ key: "PageDown", code: "PageDown", keyCode: 34 });
    await wait(60);
    const afterPageDown = scroller.scrollTop;

    await sendKey({ key: "p", code: "KeyP", keyCode: 80, modifiers: 4 });
    await wait(160);
    await sendKey({ key: "ArrowDown", code: "ArrowDown", keyCode: 40 });
    await wait(30);
    await sendKey({ key: "Enter", code: "Enter", keyCode: 13 });
    await wait(180);

    const alphaTab = [...document.querySelectorAll<HTMLElement>('[role="tab"]')].find((tab) =>
      (tab.textContent ?? "").includes("alpha.ts"),
    );

    alphaTab?.click();
    await nextFrame();
    await nextFrame();

    const activeRoleAfterTabSwitch = deepActiveElement()?.getAttribute("role") ?? null;
    const alphaScroller = await waitForScroller();
    const beforeTabPageDown = alphaScroller.scrollTop;

    await sendKey({ key: "PageDown", code: "PageDown", keyCode: 34 });
    await wait(60);
    const afterTabPageDown = alphaScroller.scrollTop;

    return JSON.stringify({
      backdropPointerEvents,
      hitTagDuringFade,
      activeRoleAfterCmdP,
      scrolledAfterCmdP: afterPageDown > beforePageDown,
      activeRoleAfterTabSwitch,
      scrolledAfterTabSwitch: afterTabPageDown > beforeTabPageDown,
    });
  } finally {
    root.unmount();
    host.remove();
  }
}
