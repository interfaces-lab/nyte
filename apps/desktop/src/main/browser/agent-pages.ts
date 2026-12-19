import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { WebContents } from "electron";
import type { ServiceHandlers } from "@nyte-ai/sdk/server";
import { agentSurface, webUrl } from "../../shared/browser-contract.ts";
import type { BrowserEvent } from "../../shared/browser-contract.ts";
import type { BrowserHolder } from "../../shared/browser-agent.ts";
import {
  capturePageRetrying,
  cdpClick,
  cdpPress,
  ensureDebugger,
  focusingGuest,
  keepingKeyboard,
  waitForLoad,
} from "./browser-runtime.ts";
import { liveGuest, pageAddress } from "./browser-surface.ts";
import type { Surface } from "./browser-surface.ts";

/** The part of the app windows' page registry that the agent's browser steps use. */
export interface AgentSurfaces {
  /** Sends a browser event to every app window. */
  readonly emit: (event: BrowserEvent) => void;
  /** Returns the open page with this ID, or `undefined` when there is none. */
  surface(id: string): Surface | undefined;
  /**
   * Returns the page with this ID, creating it when it doesn't exist, and adds `holder` to it. A
   * page stays open while anything holds it.
   */
  retain(id: string, holder: BrowserHolder): Surface;
  /** Removes `holder` from the page, and closes the page when nothing else holds it. */
  release(id: string, holder: BrowserHolder): void;
  /** Starts loading `url` in the page. It doesn't wait for the load to finish. */
  load(surface: Surface, url: string): void;
  /** Picks the app window that hosts the page, and tells the windows. */
  place(surface: Surface): void;
  /**
   * Resolves to the page's guest web contents once a window has mounted it. Resolves to
   * `undefined` if the page closes, `signal` aborts, or no guest appears within ten seconds.
   */
  guest(surface: Surface, signal?: AbortSignal): Promise<WebContents | undefined>;
  /** Closes the least recently used idle agent pages beyond the warm pool's limit. */
  reclaimIdle(): void;
  /** Marks the page as just used, so {@link AgentSurfaces.reclaimIdle} closes it last. */
  touch(surface: Surface): void;
}

/** Each chat's agent pages, and the `browser.act` handler that drives them. */
export interface BrowserPages {
  /**
   * Runs one browser tool step, such as open, click or snapshot, for a chat. A step without a
   * `page` argument acts on the chat's latest page.
   */
  readonly act: ServiceHandlers<"browser">["browser.act"];
  /** Releases every agent page. A page closes unless a Browser tab still shows it. */
  releaseAll(): void;
}

interface Args {
  readonly page?: string;
  readonly url?: string;
  readonly ref?: string;
  readonly button?: "left" | "right" | "middle";
  readonly double?: boolean;
  readonly text?: string;
  readonly clear?: boolean;
  readonly submit?: boolean;
  readonly key?: string;
  readonly direction?: "up" | "down" | "top" | "bottom";
  readonly pages?: number;
  readonly for?: "loaded" | "text" | "delay";
  readonly gone?: boolean;
  readonly ms?: number;
  readonly limit?: number;
  readonly expression?: string;
}

interface Page {
  readonly id: string;
  readonly surface: Surface;
}

/** The error a browser step fails with when no app window is open to host its page. */
export const NO_WINDOW =
  "No Nyte window is open to show the browser in. Open a Nyte window and try again.";

const OPEN_LOAD_MS = 10_000;
const MAX_SNAPSHOT_CHARS = 16_000;
const MAX_WAIT_MS = 30_000;
const DEFAULT_TEXT_WAIT_MS = 10_000;

function byRef(ref: string): string {
  return `document.querySelector('[data-nyte-ref="' + CSS.escape(${JSON.stringify(ref)}) + '"]')`;
}

function formatResult(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "bigint") return String(value);

  try {
    return JSON.stringify(value, null, 2) ?? String(value);
  } catch {
    return "[unserializable]";
  }
}

function takeSnapshot(contents: WebContents, ref?: string): Promise<string> {
  return contents.executeJavaScript(
    `(() => {
    const root = ${ref === undefined ? "document.body" : byRef(ref)};
    if (!root) throw new Error(${JSON.stringify(ref === undefined ? "Document body is empty." : `Ref ${ref} not found.`)});
    const interactive = "a,button,input,textarea,select,[role='button'],[role='link'],[role='textbox'],[contenteditable='true']";
    let nextId = 1;
    for (const node of document.querySelectorAll("[data-nyte-ref]")) {
      const n = Number((node.getAttribute("data-nyte-ref") || "").slice(1));
      if (Number.isInteger(n) && n >= nextId) nextId = n + 1;
    }
    const lines = [];
    const seen = new Set();
    let chars = 0;
    for (const el of root.querySelectorAll(interactive + ",h1,h2,h3,h4,p,li,label")) {
      if (!(el instanceof HTMLElement)) continue;
      if (el.offsetParent === null && el.tagName !== "BODY") continue;
      const isControl = el.matches(interactive);
      const label = (el.innerText || el.getAttribute("aria-label") || el.getAttribute("placeholder") || "").trim().replace(/\\s+/g, " ");
      const value = "value" in el && typeof el.value === "string" ? el.value : "";
      if (!isControl && label.length === 0) continue;
      const key = (isControl ? "c:" : "t:") + label + ":" + value;
      if (!isControl && seen.has(key)) continue;
      seen.add(key);
      const tag = el.tagName.toLowerCase();
      let line = tag + ": " + label;
      if (isControl) {
        let id = el.getAttribute("data-nyte-ref");
        if (!id) {
          id = "r" + String(nextId++);
          el.setAttribute("data-nyte-ref", id);
        }
        line = "[" + id + "] " + tag + (label ? " " + JSON.stringify(label) : "") + (value ? " value=" + JSON.stringify(value) : "");
      }
      lines.push(line);
      chars += line.length + 1;
      if (chars > ${MAX_SNAPSHOT_CHARS}) break;
    }
    const output = lines.join("\\n") || root.innerText || "";
    return output.slice(0, ${MAX_SNAPSHOT_CHARS});
  })()`,
    true,
  );
}

function focusRef(contents: WebContents, ref: string): Promise<{ x: number; y: number }> {
  return contents.executeJavaScript(
    `(() => {
    const el = ${byRef(ref)};
    if (!(el instanceof HTMLElement)) throw new Error(${JSON.stringify(`Ref ${ref} not found.`)});
    el.scrollIntoView({ block: "center", inline: "center" });
    el.focus();
    const rect = el.getBoundingClientRect();
    return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) };
  })()`,
    true,
  );
}

/**
 * Creates the agent's browser. Each chat's agent pages are ordinary pages in the app windows'
 * registry, shown in that chat's Browser tab, and `act` drives them step by step.
 */
export function agentBrowserPages(options: {
  /** The Nyte home folder. Captures are written under its `cache/browser` folder. */
  readonly nyteHome: string;
  /** The app windows' page registry, which holds the agent's pages beside the Browser tabs'. */
  readonly surfaces: AgentSurfaces;
}): BrowserPages {
  const captureDir = join(options.nyteHome, "cache", "browser");
  const { surfaces } = options;
  const chats = new Map<string, { readonly pages: Set<string>; last: string | undefined }>();
  let nextPage = 1;

  const openPage = (chat: string, url: string): Page => {
    const held = chats.get(chat) ?? { pages: new Set<string>(), last: undefined };
    const id = `p${String(nextPage++)}`;
    const surface = surfaces.retain(agentSurface(chat, id), { kind: "session", session: chat });

    if (pageAddress(surface) !== url || surface.error !== undefined) surfaces.load(surface, url);
    surfaces.emit({ kind: "browser_agent_opened", chat, surface: surface.id, url });
    chats.set(chat, held);
    held.pages.add(id);
    held.last = id;

    return { id, surface };
  };

  const findPage = (chat: string, page: string | undefined): Page => {
    const held = chats.get(chat);
    const id = page ?? held?.last;
    const surface =
      id === undefined || held?.pages.has(id) !== true
        ? undefined
        : surfaces.surface(agentSurface(chat, id));

    if (id === undefined || surface === undefined || surface.destroyed) {
      throw new Error(
        page === undefined
          ? "No open browser page for this chat. Call open first."
          : `Browser page "${page}" was not found.`,
      );
    }

    return { id, surface };
  };

  const operate = async <T>(
    { id, surface }: Page,
    signal: AbortSignal,
    run: (contents: WebContents) => Promise<T>,
  ): Promise<T> => {
    surface.operations += 1;
    surfaces.touch(surface);
    surfaces.place(surface);

    try {
      const contents = await surfaces.guest(surface, signal);

      if (contents === undefined || contents.isDestroyed()) {
        signal.throwIfAborted();
        throw new Error(surface.destroyed ? `Browser page "${id}" was closed.` : NO_WINDOW);
      }
      contents.setBackgroundThrottling(false);
      surfaces.reclaimIdle();

      return await run(contents);
    } finally {
      surface.operations -= 1;
      surfaces.touch(surface);
      if (surface.operations === 0) liveGuest(surface)?.setBackgroundThrottling(true);
      surfaces.place(surface);
      surfaces.reclaimIdle();
    }
  };

  const input = <T>(
    page: Page,
    signal: AbortSignal,
    run: (contents: WebContents) => Promise<T>,
  ): Promise<T> => {
    page.surface.pressed.splice(0);

    return operate(page, signal, (contents) => {
      ensureDebugger(contents);

      return keepingKeyboard(contents, () => run(contents));
    });
  };

  const act: BrowserPages["act"] = async (params, { signal }) => {
    const { action, chat } = params;
    // oxlint-disable-next-line typescript/consistent-type-assertions -- the server checked the args against the browser tool's schema
    const args = params.args as Args;
    const required = <Key extends keyof Args>(key: Key): NonNullable<Args[Key]> => {
      const value = args[key];

      if (value === undefined || value === "") throw new Error(`${action} needs ${key}.`);

      return value;
    };

    if (action === "open") {
      const url = webUrl(required("url"));

      if (url === undefined) throw new Error("Only http and https URLs can be opened");
      const page = openPage(chat, url);

      return operate(page, signal, async (contents) => {
        await waitForLoad(contents, OPEN_LOAD_MS, signal, true);
        const { error } = page.surface;

        if (error !== undefined) {
          throw new Error(`${url} did not load: ${error.description} (${String(error.code)}).`);
        }
        const snapshot = await takeSnapshot(contents);

        return {
          text: `${contents.getTitle()}\n${contents.getURL()}\n\n${snapshot}`.trim(),
          page: page.id,
        };
      });
    }

    const page = findPage(chat, args.page);
    const answer = (text: string): { text: string; page: string } => ({ text, page: page.id });

    switch (action) {
      case "snapshot":
        return answer(await operate(page, signal, (contents) => takeSnapshot(contents, args.ref)));

      case "click": {
        const ref = required("ref");

        await input(page, signal, async (contents) =>
          cdpClick(
            contents,
            await focusRef(contents, ref),
            args.button ?? "left",
            args.double === true ? 2 : 1,
          ),
        );

        return answer(`Clicked ${ref}.`);
      }

      case "type": {
        const ref = required("ref");

        await input(page, signal, async (contents) => {
          await cdpClick(contents, await focusRef(contents, ref));
          if (args.clear === true) {
            await contents.executeJavaScript(
              `(() => {
                const el = ${byRef(ref)};
                if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
                  el.value = "";
                  el.dispatchEvent(new Event("input", { bubbles: true }));
                }
              })()`,
              true,
            );
          }
          await contents.debugger.sendCommand("Input.insertText", { text: args.text ?? "" });
          if (args.submit === true) await cdpPress(contents, "Enter");
        });

        return answer(`Typed into ${ref}.`);
      }

      case "press": {
        const key = required("key");
        const pressed = await input(page, signal, async (contents) => {
          if (args.ref === undefined) await focusingGuest(contents);
          else await cdpClick(contents, await focusRef(contents, args.ref));

          return cdpPress(contents, key);
        });

        if (!pressed) throw new Error(`Unknown key "${key}".`);

        return answer(`Pressed ${key}.`);
      }

      case "scroll": {
        const direction = required("direction");
        const delta = Math.max(0.1, args.pages ?? 1);
        const target =
          args.ref === undefined
            ? "null"
            : `(${byRef(args.ref)} ?? (() => { throw new Error(${JSON.stringify(`Ref ${args.ref} not found.`)}); })())`;

        await operate(page, signal, (contents) =>
          contents.executeJavaScript(
            `(() => {
            const target = ${target};
            const scroller = target ?? document.scrollingElement ?? document.documentElement;
            const delta = Math.round((target ? target.clientHeight : window.innerHeight) * ${delta});
            const direction = ${JSON.stringify(direction)};
            if (direction === "top") scroller.scrollTo(0, 0);
            else if (direction === "bottom") scroller.scrollTo(0, scroller.scrollHeight);
            else scroller.scrollBy(0, direction === "up" ? -delta : delta);
          })()`,
            true,
          ),
        );

        return answer(`Scrolled ${direction}.`);
      }

      case "wait": {
        const waitFor = required("for");

        if (waitFor === "loaded") {
          await operate(page, signal, (contents) => waitForLoad(contents, MAX_WAIT_MS, signal));

          return answer("Page finished loading.");
        }

        if (waitFor === "delay") {
          const delayMs = Math.min(MAX_WAIT_MS, Math.max(0, args.ms ?? 0));

          await sleep(delayMs, undefined, { signal });

          return answer(`Waited ${delayMs} ms.`);
        }

        const needle = required("text");
        const gone = args.gone === true;
        const timeoutMs = Math.min(MAX_WAIT_MS, Math.max(100, args.ms ?? DEFAULT_TEXT_WAIT_MS));

        await operate(page, signal, (contents) =>
          contents.executeJavaScript(
            `new Promise((resolve, reject) => {
              const check = () => (document.body ? document.body.innerText : "").includes(${JSON.stringify(needle)}) !== ${String(gone)};
              if (check()) { resolve(true); return; }
              const timer = setTimeout(() => {
                observer.disconnect();
                reject(new Error("Timed out waiting for text."));
              }, ${timeoutMs});
              const observer = new MutationObserver(() => {
                if (!check()) return;
                clearTimeout(timer);
                observer.disconnect();
                resolve(true);
              });
              observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
            })`,
            true,
          ),
        );

        return answer(gone ? `Text "${needle}" disappeared.` : `Text "${needle}" appeared.`);
      }

      case "console": {
        const lines = page.surface.consoleLines;
        const shown = lines.slice(-Math.min(200, Math.max(1, args.limit ?? 50)));

        if (args.clear === true) lines.length = 0;

        return answer(shown.length === 0 ? "(no console output)" : shown.join("\n"));
      }

      case "capture": {
        const image = await operate(page, signal, (contents) => capturePageRetrying(contents));

        if (image === undefined) throw new Error(`Page ${page.id} could not be captured.`);
        mkdirSync(captureDir, { recursive: true });
        const path = join(captureDir, `${page.id}-${Date.now()}.png`);

        writeFileSync(path, image.toPNG());

        return { ...answer(`Captured page ${page.id}.`), image: path };
      }

      case "evaluate": {
        const expression = required("expression");
        const script =
          args.ref === undefined
            ? `(${expression})`
            : `((node) => { if (!node) throw new Error(${JSON.stringify(`Ref ${args.ref} not found.`)}); return (${expression}); })(${byRef(args.ref)})`;

        return answer(
          formatResult(
            await operate(page, signal, (contents) => contents.executeJavaScript(script, true)),
          ),
        );
      }

      default: {
        const _exhaustive: never = action;

        throw new Error(`Unsupported browser action: ${String(_exhaustive)}`);
      }
    }
  };

  return {
    act,
    releaseAll() {
      for (const [chat, { pages }] of chats) {
        for (const id of pages) {
          surfaces.release(agentSurface(chat, id), { kind: "session", session: chat });
        }
      }
      chats.clear();
    },
  };
}
