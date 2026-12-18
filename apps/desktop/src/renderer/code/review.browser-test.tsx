import type { Connection } from "@nyte-ai/sdk/connect";
import { applyDisplayMode } from "@nyte-ai/ui/appearance";
import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import { createRoot } from "react-dom/client";
import "../theme/global.css";
import "../theme/tokens.stylex.ts";
import { receiveChatExcerpts } from "../composer/add-to-chat.ts";
import type { MessageReference } from "../composer/message-references.ts";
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

const FOLDER = "/tmp/nyte-review-test";
const PATH = "src/edit.ts";

const BASE = Array.from(
  { length: 30 },
  (_, index) => `const line${String(index + 1)} = ${String(index + 1)};\n`,
).join("");

const CURRENT = BASE.replace(
  "const line5 = 5;\n",
  "const line5 = 50;\nconst added = true;\n",
).replace("const line20 = 20;\nconst line21 = 21;\n", "");

interface Calls {
  readonly keep: unknown[];
  readonly change: unknown[];
  readonly save: unknown[];
}

function readPath(params: unknown): string | undefined {
  if (typeof params !== "object" || params === null || !("path" in params)) return undefined;

  return typeof params.path === "string" ? params.path : undefined;
}

function stubConnection(calls: Calls): Connection {
  let version = 1;
  const open = { kind: "open" as const, server: { version: "0.4.0", api: 1 }, sameSchema: true };
  const stub = {
    state: {
      get: () => open,
      subscribe: (): (() => void) => () => {},
    },
    wake: () => {},
    close: () => {},
    call: (method: string, params: unknown): Promise<unknown> => {
      switch (method) {
        case "documents.read":
          return Promise.resolve({ text: readPath(params) === PATH ? CURRENT : "", version });
        case "documents.change":
          calls.change.push(params);
          version += 1;

          return Promise.resolve({ version });
        case "documents.save":
          calls.save.push(params);

          return Promise.resolve({ cursor: "2", version: "saved" });
        case "review.keep":
          calls.keep.push(params);

          return Promise.resolve({ version: 9 });
        case "language.symbols":
          return Promise.resolve({ symbols: [] });
        case "language.tokens":
          return Promise.resolve({ types: [], modifiers: [], data: [] });
        case "language.status":
          return Promise.resolve({ servers: [] });
        default:
          return Promise.resolve({});
      }
    },
    async *watch(method: string, params: unknown, options?: { readonly signal?: AbortSignal }) {
      if (method === "documents.open") {
        yield { text: readPath(params) === PATH ? CURRENT : "", version: 1, disk: "present" };
      } else if (method === "files.watch") {
        yield { cursor: "1", root: FOLDER, files: [PATH], ignored: [] };
      } else if (method === "git.watch") {
        yield { files: [] };
      } else if (method === "language.diagnostics") {
        yield { diagnostics: [] };
      } else if (method === "review.watch") {
        yield { files: [{ path: PATH, base: BASE, created: false, chats: [], version: 3 }] };
      }

      await new Promise<void>((resolve) => {
        if (options?.signal?.aborted === true) resolve();
        else options?.signal?.addEventListener("abort", () => resolve(), { once: true });
      });
    },
  };

  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- a stub of the workspace, document and review calls App makes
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

async function until<Value>(
  read: () => Value | undefined | null | false,
  what: string,
): Promise<Value> {
  for (let frame = 0; frame < 240; frame += 1) {
    const value = read();

    if (value !== undefined && value !== null && value !== false) return value;
    await nextFrame();
  }
  const hosts = [...document.querySelectorAll("*")].filter(
    (element) => element.shadowRoot !== null,
  );

  throw new Error(
    `Timed out waiting for ${what}: ${window.fixtureFailure ?? "no error"} | ${hosts.map((element) => element.tagName).join(",")} | ${document.body.innerText.slice(0, 400)}`,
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

function background(root: ShadowRoot, selector: string, layer?: "::after"): string {
  const element = root.querySelector(selector);

  return element === null ? "missing" : getComputedStyle(element, layer).backgroundColor;
}

function buttonIn(container: Element | null, label: string): HTMLButtonElement | undefined {
  return [...(container?.querySelectorAll("button") ?? [])].find(
    (button) => button.textContent === label || button.getAttribute("aria-label") === label,
  );
}

function deepActiveElement(): Element | null {
  let element = document.activeElement;

  while (element?.shadowRoot?.activeElement != null) element = element.shadowRoot.activeElement;

  return element;
}

export async function run(): Promise<string> {
  applyDisplayMode("dark");
  applyAppearance(deviceSettings);
  ensureHighlighterPreloaded(["typescript"]);

  const calls: Calls = { keep: [], change: [], save: [] };
  const added: MessageReference[] = [];
  const stopReceiving = receiveChatExcerpts((excerpt) => {
    if ("reference" in excerpt && excerpt.reference !== undefined) added.push(excerpt.reference);

    return document.body;
  });
  const host = document.createElement("div");

  host.style.cssText = "width:100vw;height:100vh;display:flex;";
  document.body.append(host);
  const root = createRoot(host);

  try {
    root.render(
      <TooltipProvider>
        <App
          connection={stubConnection(calls)}
          folder={FOLDER}
          home="/Users/test"
          settings={deviceSettings}
          initialTab={{ kind: "file", path: PATH }}
        />
      </TooltipProvider>,
    );

    const shadow = await until(editorRoot, "the editor");

    await until(() => document.querySelector("[data-review-hunk]"), "the review annotations");
    await until(() => shadow.querySelector('[data-line="6"]'), "the added rows");

    const plain = background(shadow, '[data-line="3"]', "::after");
    const addedRow = background(shadow, '[data-line="6"]', "::after");
    const addedGutter = background(shadow, '[data-column-number="6"]');
    const removedBlock = [...document.querySelectorAll('[data-review-hunk] [role="group"]')].map(
      (group) => group.textContent,
    );
    const removedGutter = background(
      shadow,
      '[data-column-number="4"] + [data-gutter-buffer="annotation"]',
    );
    const pureRemovedGutter = background(
      shadow,
      '[data-column-number="20"] + [data-gutter-buffer="annotation"]',
    );
    const tab = [...document.querySelectorAll('[role="tab"]')].map(
      (element) => element.textContent,
    );
    const status = document.querySelector('footer[aria-label="Status bar"]')?.textContent ?? "";

    await sendKey({ key: "F7", code: "F7", keyCode: 118 });
    const actions = await until(
      () => document.querySelector('[role="toolbar"][aria-label="Review this edit"]'),
      "the hunk's actions after F7",
    );
    const actionsRect = actions.getBoundingClientRect();
    const firstAdded = shadow.querySelector('[data-line="5"]')?.getBoundingClientRect();
    const blockTop = document.querySelector("[data-review-hunk]")?.getBoundingClientRect().top;
    const fileBar = document.querySelector(
      '[role="toolbar"][aria-label="Review edits in this file"]',
    );
    const fileBarLabel = fileBar?.querySelector('[aria-live="polite"]')?.textContent ?? "";

    buttonIn(actions, "Keep")?.click();
    await until(() => calls.keep.length > 0, "review.keep");
    await until(
      () => document.querySelectorAll("[data-review-hunk]").length === 1,
      "the kept hunk to clear",
    );
    const keptPlainAgain = background(shadow, '[data-line="6"]', "::after");

    await sendKey({ key: "F7", code: "F7", keyCode: 118 });
    const second = await until(
      () => document.querySelector('[role="toolbar"][aria-label="Review this edit"]'),
      "the second hunk's actions",
    );

    buttonIn(second, "Comment")?.click();
    const box = await until(
      () => document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Comment"]'),
      "the comment box",
    );
    await until(() => deepActiveElement() === box, "the comment box to take focus");
    for (const character of "put them back") {
      await sendKey({ key: character, code: "", keyCode: 0, text: character });
    }
    const typedInBox = box.value;
    const editorUntouched = calls.change.length === 0;

    buttonIn(box.closest("[data-review-ui]"), "Add to Chat")?.click();
    await until(() => added.length > 0, "the comment in the chat");

    await sendKey({ key: "F7", code: "F7", keyCode: 118 });
    const again = await until(
      () => document.querySelector('[role="toolbar"][aria-label="Review this edit"]'),
      "the second hunk's actions again",
    );

    buttonIn(again, "Undo")?.click();
    await until(() => calls.save.length > 0, "documents.save after Undo");

    return JSON.stringify({
      tintedRow: addedRow !== plain && addedRow !== "missing",
      tintedGutter: addedGutter !== "missing" && addedGutter !== "rgba(0, 0, 0, 0)",
      tintedRemovedGutter: removedGutter !== "missing" && removedGutter !== "rgba(0, 0, 0, 0)",
      tintedPureRemovedGutter:
        pureRemovedGutter !== "missing" && pureRemovedGutter !== "rgba(0, 0, 0, 0)",
      removedBlock,
      tab,
      status: status.includes("1 File to Review"),
      actionsAtHunkTop: blockTop !== undefined && Math.abs(actionsRect.top - blockTop) <= 2,
      actionsOnTheRight:
        firstAdded !== undefined && actionsRect.right > firstAdded.left + firstAdded.width / 2,
      fileBarLabel,
      keep: calls.keep,
      keptPlainAgain: keptPlainAgain === plain,
      typedInBox,
      editorUntouched,
      added,
      change: calls.change,
      save: calls.save.length,
    });
  } finally {
    stopReceiving();
    root.unmount();
    host.remove();
  }
}
