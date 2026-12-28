import type { Connection } from "@nyte-ai/sdk/connect";
import { applyDisplayMode } from "@nyte-ai/ui/appearance";
import "../theme/tokens.stylex.ts";
import { ensureHighlighterPreloaded } from "../code/app-commands.ts";
import { applyAppearance } from "../code/appearance.ts";
import { mountCode } from "../code/mount-code.tsx";
import { deviceSettings } from "../code/settings/device.ts";
import { editorSettings } from "../lib/editor-settings.ts";

declare global {
  interface Window {
    readonly rendererKey: (payload: string) => void;
    readonly rendererMouse: (payload: string) => void;
  }
}

const FOLDER = "/tmp/nyte-inlay-hints-test";
const PATH = "src/total.ts";
const TEXT = 'function pick(a: number, b: string) { return a; }\nconst total = pick(1, "x");\n';
const LONG = ": Promise<{ totals: Map<string,number>; largest: Entry[] }>";

function hints([a, b]: readonly [string, string]): unknown[] {
  return [
    { position: { line: 0, character: 35 }, label: LONG, kind: 1, paddingLeft: true },
    { position: { line: 1, character: 11 }, label: ": number", kind: 1, paddingLeft: true },
    { position: { line: 1, character: 19 }, label: a, kind: 2, paddingRight: true },
    { position: { line: 1, character: 22 }, label: [{ value: b }], kind: 2, paddingRight: true },
  ];
}

function stubConnection() {
  let pulse = Promise.withResolvers<void>();
  const server = {
    answer: hints(["a:", "b:"]),
    held: Promise.resolve(),
    asked: 0,
    refresh: () => {
      pulse.resolve();
      pulse = Promise.withResolvers<void>();
    },
  };
  const ended = (signal: AbortSignal | undefined): Promise<void> =>
    new Promise((resolve) => {
      if (signal?.aborted === true) resolve();
      else signal?.addEventListener("abort", () => resolve(), { once: true });
    });
  const open = { kind: "open", server: { version: "0.4.0", api: 1 }, fit: "fits" };
  const stub = {
    state: {
      get: () => open,
      subscribe: (): (() => void) => () => {},
    },
    wake: () => {},
    close: () => {},
    supports: () => true,
    call: async (method: string, params: Record<string, unknown>): Promise<unknown> => {
      switch (method) {
        case "documents.read":
          return { text: TEXT, version: 1 };
        case "documents.change":
          return { version: 2 };
        case "language.request": {
          if (params["method"] !== "textDocument/inlayHint") return { result: null };
          server.asked += 1;
          const { answer } = server;
          await server.held;

          return { result: answer };
        }
        case "language.tokens":
          return { types: [], modifiers: [], data: [] };
        case "language.status":
          return { servers: [] };
        default:
          return {};
      }
    },
    async *watch(method: string, _params: unknown, options?: { readonly signal?: AbortSignal }) {
      const signal = options?.signal;
      const stopped = (): boolean => signal?.aborted === true;

      if (method === "language.refreshes") {
        while (!stopped()) {
          await Promise.race([pulse.promise, ended(signal)]);
          if (!stopped()) yield {};
        }

        return;
      }
      const first: Readonly<Record<string, object>> = {
        "documents.open": { text: TEXT, version: 1, disk: "present" },
        "files.watch": { cursor: "1", root: FOLDER, files: [PATH], ignored: [] },
        "git.watch": { files: [] },
        "review.watch": { files: [] },
        "language.diagnostics": { diagnostics: [] },
      };

      if (first[method] !== undefined) yield first[method];
      await ended(signal);
    },
  };

  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- a stub of the workspace, document and language calls App makes
  return { connection: stub as unknown as Connection, server };
}

const KEYS: Readonly<Record<string, { readonly code: string; readonly keyCode: number }>> = {
  ArrowDown: { code: "ArrowDown", keyCode: 40 },
  ArrowRight: { code: "ArrowRight", keyCode: 39 },
  Home: { code: "Home", keyCode: 36 },
};

function send(stroke: object): Promise<void> {
  return new Promise((resolve) => {
    document.addEventListener("renderer-key-pressed", () => resolve(), { once: true });
    window.rendererKey(JSON.stringify(stroke));
  });
}

async function press(key: string, times = 1): Promise<void> {
  for (let step = 0; step < times; step += 1) await send({ key, ...KEYS[key] });
}

function click({ left, top, width, height }: DOMRect): void {
  const at = { x: left + width / 2, y: top + height / 2, button: "left", clickCount: 1 };

  window.rendererMouse(JSON.stringify({ type: "mouseMoved", x: at.x, y: at.y }));
  window.rendererMouse(JSON.stringify({ type: "mousePressed", ...at }));
  window.rendererMouse(JSON.stringify({ type: "mouseReleased", ...at }));
}

async function until<Value>(
  read: () => Value | undefined | null | false,
  what: string,
): Promise<Value> {
  for (let frame = 0; frame < 240; frame += 1) {
    const value = read();

    if (value !== undefined && value !== null && value !== false) return value;
    await new Promise((resolve) => requestAnimationFrame(resolve));
  }

  throw new Error(`Timed out waiting for ${what}, at ${caret() ?? "no caret"}`);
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

function row(root: ShadowRoot, line: number): HTMLElement {
  const found = root.querySelector<HTMLElement>(`[data-line="${String(line)}"]`);

  if (found === null) throw new Error(`Line ${String(line)} isn't drawn`);

  return found;
}

function drawn(root: ShadowRoot, line: number): string {
  const walker = document.createTreeWalker(row(root, line));
  let text = "";

  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    if (node instanceof HTMLElement && node.dataset.inlay !== undefined) {
      text += `‹${node.dataset.inlay}›`;
    } else if (node.nodeType === Node.TEXT_NODE) text += node.textContent;
  }

  return text.replace(/\n$/u, "");
}

function inlay(root: ShadowRoot, label: string): HTMLElement {
  const found = root.querySelector<HTMLElement>(`[data-inlay="${label}"]`);

  if (found === null) throw new Error(`No inlay ${label}`);

  return found;
}

function caret(): string | undefined {
  return /Ln \d+, Col \d+/u.exec(
    document.querySelector('footer[aria-label="Status bar"]')?.textContent ?? "",
  )?.[0];
}

function caretLeft(root: ShadowRoot): number {
  return root.querySelector("[data-caret]")?.getBoundingClientRect().left ?? Number.NaN;
}

export async function run(): Promise<string> {
  applyDisplayMode("dark");
  applyAppearance(deviceSettings);
  ensureHighlighterPreloaded(["typescript"]);
  const wrapped = editorSettings.wordWrap.get();

  editorSettings.inlayHints.set(true);
  editorSettings.wordWrap.set(false);
  const { connection, server } = stubConnection();
  const first = Promise.withResolvers<void>();

  server.held = first.promise;
  const view = mountCode({
    connection,
    folder: FOLDER,
    initialTab: { kind: "file", path: PATH },
    initialSidebarOpen: false,
    flex: true,
  });

  try {
    view.render();
    const shadow = await until(editorRoot, "the editor");

    await until(
      () => server.asked > 0 && drawn(shadow, 2) === 'const total = pick(1, "x");',
      "the question",
    );
    const unanswered = shadow.querySelectorAll("[data-inlay]").length;
    const heightBefore = row(shadow, 2).getBoundingClientRect().height;

    first.resolve();
    await until(() => shadow.querySelectorAll("[data-inlay]").length === 4, "the hints");
    const answered = [drawn(shadow, 1), drawn(shadow, 2)];
    const sameHeight = row(shadow, 2).getBoundingClientRect().height === heightBefore;
    const text = row(shadow, 2).textContent.replace(/\n$/u, "");
    const title = shadow.querySelector<HTMLElement>("[title]")?.title;

    server.answer = hints(["first:", "second:"]);
    server.refresh();
    await until(
      () => shadow.querySelector('[data-inlay="first:"]'),
      "the hints the server refreshed",
    );
    const refreshed = drawn(shadow, 2);

    await until(() => caret() === "Ln 1, Col 1", "the caret at the start");
    await press("ArrowDown");
    await press("ArrowRight", 19);
    await until(() => caret() === "Ln 2, Col 20", "the caret before 1");
    const beforeHint =
      caretLeft(shadow) <= inlay(shadow, "first:").getBoundingClientRect().left + 1;

    await press("ArrowRight");
    await until(() => caret() === "Ln 2, Col 21", "the caret after 1");
    const afterHint = caretLeft(shadow) > inlay(shadow, "first:").getBoundingClientRect().right;

    click(inlay(shadow, "second:").getBoundingClientRect());
    const clicked = await until(() => caret() !== "Ln 2, Col 21" && caret(), "the click");

    await press("Home");
    server.held = new Promise(() => {});
    await send({ key: "x", code: "", keyCode: 0, text: "x" });
    await until(() => drawn(shadow, 2).startsWith("x"), "the typed character");
    const moved = drawn(shadow, 2);

    editorSettings.inlayHints.set(false);
    await until(() => shadow.querySelector("[data-inlay]") === null, "the hints to go");
    const off = drawn(shadow, 2);

    return JSON.stringify({
      unanswered,
      answered,
      sameHeight,
      text,
      title,
      refreshed,
      beforeHint,
      afterHint,
      clicked,
      moved,
      off,
    });
  } finally {
    editorSettings.inlayHints.set(true);
    editorSettings.wordWrap.set(wrapped);
    view.unmount();
  }
}
