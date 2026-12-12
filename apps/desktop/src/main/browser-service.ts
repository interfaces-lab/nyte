import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { WebContents } from "electron";
import type { ApiJSONObject, ServiceHandlers } from "@nyte-ai/sdk/server";
import { dial } from "@nyte-ai/sdk/server/node";
import { agentSurface } from "../shared/browser-contract.ts";
import { NO_WINDOW, openAgentPage, operate } from "./browser/browser-agent-surface.ts";
import type { AgentSurfaces } from "./browser/browser-agent-surface.ts";
import {
  capturePageRetrying,
  cdpClick,
  cdpEnter,
  cdpPress,
  ensureDebugger,
  focusingGuest,
  keepingKeyboard,
  waitForLoad,
} from "./browser/browser-runtime.ts";
import { webUrl } from "./browser/browser-policy.ts";
import type { Surface } from "./browser/browser-surface.ts";

export interface BrowserServiceOptions {
  readonly nyteHome: string;
  /** The pages the app windows host; an agent's page is one of them, shown in its chat's Browser tab. */
  readonly surfaces: AgentSurfaces;
}

export interface BrowserServiceHandle {
  stop(): void;
}

interface BrowserPage {
  readonly id: string;
  readonly surface: Surface;
}

interface ChatPages {
  readonly pages: Set<string>;
  lastPageId: string | undefined;
}

type BrowserActHandler = ServiceHandlers<"browser">["browser.act"];

const FIRST_RETRY_MS = 100;
const LAST_RETRY_MS = 5000;
const OPEN_LOAD_MS = 10_000;
const MAX_SNAPSHOT_CHARS = 16_000;
const MAX_WAIT_MS = 30_000;
const DEFAULT_TEXT_WAIT_MS = 10_000;

function stringArg(args: ApiJSONObject, key: string): string | undefined {
  const value = args[key];

  return typeof value === "string" ? value : undefined;
}

function requiredStringArg(args: ApiJSONObject, key: string): string {
  const value = stringArg(args, key);

  if (value === undefined || value.length === 0) {
    throw new Error(`Missing required string argument "${key}".`);
  }

  return value;
}

function booleanArg(args: ApiJSONObject, key: string): boolean {
  return args[key] === true;
}

function numberArg(args: ApiJSONObject, key: string): number | undefined {
  const value = args[key];

  return typeof value === "number" ? value : undefined;
}

function formatResult(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === undefined) return "undefined";
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") {
    return String(value);
  }

  try {
    return JSON.stringify(value, null, 2) ?? "undefined";
  } catch {
    return "[unserializable]";
  }
}

async function evalInPage(contents: WebContents, script: string): Promise<unknown> {
  return contents.executeJavaScript(script, true);
}

async function takeSnapshot(contents: WebContents, ref?: string): Promise<string> {
  const refJson = JSON.stringify(ref ?? null);
  const limitJson = JSON.stringify(MAX_SNAPSHOT_CHARS);
  const script = `(() => {
    const targetRef = ${refJson};
    const maxChars = ${limitJson};
    const root = targetRef ? document.querySelector('[data-nyte-ref="' + CSS.escape(targetRef) + '"]') : document.body;
    if (!root) throw new Error(targetRef ? "Ref " + targetRef + " not found." : "Document body is empty.");
    const interactive = "a,button,input,textarea,select,[role='button'],[role='link'],[role='textbox'],[contenteditable='true']";
    let nextId = 1;
    const existing = document.querySelectorAll("[data-nyte-ref]");
    for (const node of existing) {
      const n = Number((node.getAttribute("data-nyte-ref") || "").slice(1));
      if (Number.isInteger(n) && n >= nextId) nextId = n + 1;
    }
    const ensureRef = (el) => {
      let id = el.getAttribute("data-nyte-ref");
      if (!id) {
        id = "r" + String(nextId++);
        el.setAttribute("data-nyte-ref", id);
      }
      return id;
    };
    const lines = [];
    const seen = new Set();
    const nodes = root.querySelectorAll(interactive + ",h1,h2,h3,h4,p,li,label");
    for (const el of nodes) {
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
      if (isControl) {
        const id = ensureRef(el);
        const suffix = value ? " value=" + JSON.stringify(value) : "";
        lines.push("[" + id + "] " + tag + (label ? " " + JSON.stringify(label) : "") + suffix);
      } else {
        lines.push(tag + ": " + label);
      }
      if (lines.join("\\n").length >= maxChars) break;
    }
    const output = lines.join("\\n");
    return output.length > maxChars ? output.slice(0, maxChars) : (output || (root.innerText || "").slice(0, maxChars));
  })()`;

  const result = await evalInPage(contents, script);

  return typeof result === "string" ? result : "";
}

async function waitForPageLoad(contents: WebContents, signal: AbortSignal): Promise<void> {
  if (!contents.isLoading()) return;

  await new Promise<void>((resolve, reject) => {
    const done = (): void => {
      contents.off("did-stop-loading", done);
      signal.removeEventListener("abort", onAbort);
      resolve();
    };
    const onAbort = (): void => {
      contents.off("did-stop-loading", done);
      reject(new Error("Wait aborted."));
    };

    contents.once("did-stop-loading", done);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

async function focusRef(
  contents: WebContents,
  ref: string,
): Promise<{ readonly x: number; readonly y: number }> {
  const script = `(() => {
    const el = document.querySelector('[data-nyte-ref="' + CSS.escape(${JSON.stringify(ref)}) + '"]');
    if (!(el instanceof HTMLElement)) throw new Error("Ref " + ${JSON.stringify(ref)} + " not found.");
    el.scrollIntoView({ block: "center", inline: "center" });
    el.focus();
    const rect = el.getBoundingClientRect();
    return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) };
  })()`;
  const raw = await evalInPage(contents, script);

  if (
    typeof raw === "object" &&
    raw !== null &&
    "x" in raw &&
    typeof raw.x === "number" &&
    "y" in raw &&
    typeof raw.y === "number"
  ) {
    return { x: raw.x, y: raw.y };
  }

  throw new Error(`Ref ${ref} has no layout box.`);
}

export interface BrowserPages {
  readonly act: BrowserActHandler;
  /** Lets every agent page go, closing the ones no Browser tab still shows. */
  releaseAll(): void;
}

/** Each chat's agent pages, as pages the app windows host, and the `browser.act` steps that drive them. */
export function agentBrowserPages(options: BrowserServiceOptions): BrowserPages {
  const captureDir = join(options.nyteHome, "cache", "browser");
  const { surfaces } = options;
  const chats = new Map<string, ChatPages>();
  let nextPageNumber = 1;

  const resolvePage = (chat: string, pageId?: string): BrowserPage => {
    const group = chats.get(chat);
    const id = pageId ?? group?.lastPageId;
    const surface =
      id === undefined || group?.pages.has(id) !== true
        ? undefined
        : surfaces.surface(agentSurface(chat, id));

    if (id === undefined || surface === undefined || surface.destroyed) {
      throw new Error(
        pageId === undefined
          ? "No open browser page for this chat. Call open first."
          : `Browser page "${pageId}" was not found.`,
      );
    }

    return { id, surface };
  };

  const openPage = (chat: string, url: string): BrowserPage => {
    let group = chats.get(chat);

    if (group === undefined) {
      group = { pages: new Set(), lastPageId: undefined };
      chats.set(chat, group);
    }
    const id = `p${nextPageNumber}`;

    nextPageNumber += 1;

    const surface = openAgentPage(surfaces, { chat, surface: agentSurface(chat, id), url });

    if (surface === undefined) throw new Error("Only web addresses open in the browser.");

    group.pages.add(id);
    group.lastPageId = id;

    return { id, surface };
  };

  const act = async <T>(
    page: BrowserPage,
    signal: AbortSignal,
    run: (contents: WebContents) => Promise<T>,
  ): Promise<T> => {
    const closed = Symbol("closed");
    const result = await operate<T | typeof closed>(surfaces, page.surface, closed, signal, run);

    if (result === closed) {
      signal.throwIfAborted();

      throw new Error(page.surface.destroyed ? `Browser page "${page.id}" was closed.` : NO_WINDOW);
    }

    return result;
  };

  const handleBrowserAct: BrowserActHandler = async (params, answering) => {
    const { action, args, chat } = params;
    const requestedPage = stringArg(args, "page");
    const { signal } = answering;

    switch (action) {
      case "open": {
        const url = webUrl(requiredStringArg(args, "url"));

        if (url === undefined) throw new Error("Only http and https URLs can be opened");
        const page = openPage(chat, url);

        return act(page, signal, async (contents) => {
          await waitForLoad(contents, OPEN_LOAD_MS, signal, true);
          const error = page.surface.error;

          if (error !== undefined) {
            throw new Error(`${url} did not load: ${error.description} (${String(error.code)}).`);
          }

          const snapshot = await takeSnapshot(contents);
          const title = contents.getTitle();
          const loadedUrl = contents.getURL();

          return {
            text: `${title}\n${loadedUrl}\n\n${snapshot}`.trim(),
            page: page.id,
          };
        });
      }

      case "snapshot": {
        const page = resolvePage(chat, requestedPage);
        const text = await act(page, signal, (contents) =>
          takeSnapshot(contents, stringArg(args, "ref")),
        );

        return { text, page: page.id };
      }

      case "click": {
        const page = resolvePage(chat, requestedPage);
        const ref = requiredStringArg(args, "ref");
        const rawButton = stringArg(args, "button");
        const button = rawButton === "right" || rawButton === "middle" ? rawButton : "left";
        const clickCount = booleanArg(args, "double") ? 2 : 1;

        page.surface.pressed.splice(0);
        await act(page, signal, (contents) => {
          ensureDebugger(contents);

          return keepingKeyboard(contents, async () => {
            const point = await focusRef(contents, ref);

            await cdpClick(contents, point, button, clickCount);
          });
        });

        return { text: `Clicked ${ref}.`, page: page.id };
      }

      case "type": {
        const page = resolvePage(chat, requestedPage);
        const ref = requiredStringArg(args, "ref");
        const text = stringArg(args, "text") ?? "";
        const clear = booleanArg(args, "clear");
        const submit = booleanArg(args, "submit");

        page.surface.pressed.splice(0);
        await act(page, signal, (contents) => {
          ensureDebugger(contents);

          return keepingKeyboard(contents, async () => {
            const point = await focusRef(contents, ref);

            await cdpClick(contents, point);
            if (clear) {
              await evalInPage(
                contents,
                `(() => {
                  const el = document.querySelector('[data-nyte-ref="' + CSS.escape(${JSON.stringify(ref)}) + '"]');
                  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
                    el.value = "";
                    el.dispatchEvent(new Event("input", { bubbles: true }));
                  }
                })()`,
              );
            }
            await contents.debugger.sendCommand("Input.insertText", { text });
            if (submit) await cdpEnter(contents);
          });
        });

        return { text: `Typed into ${ref}.`, page: page.id };
      }

      case "press": {
        const page = resolvePage(chat, requestedPage);
        const key = requiredStringArg(args, "key");
        const ref = stringArg(args, "ref");

        page.surface.pressed.splice(0);
        const pressed = await act(page, signal, (contents) => {
          ensureDebugger(contents);

          return keepingKeyboard(contents, async () => {
            if (ref === undefined) await focusingGuest(contents);
            else await cdpClick(contents, await focusRef(contents, ref));

            return cdpPress(contents, key);
          });
        });

        if (!pressed) throw new Error(`Unknown key "${key}".`);

        return { text: `Pressed ${key}.`, page: page.id };
      }

      case "scroll": {
        const page = resolvePage(chat, requestedPage);
        const direction = requiredStringArg(args, "direction");
        const ref = stringArg(args, "ref");
        const pages = Math.max(0.1, numberArg(args, "pages") ?? 1);

        await act(page, signal, (contents) =>
          evalInPage(
            contents,
            `(() => {
            const targetRef = ${JSON.stringify(ref ?? null)};
            const direction = ${JSON.stringify(direction)};
            const pages = ${JSON.stringify(pages)};
            const target = targetRef ? document.querySelector('[data-nyte-ref="' + CSS.escape(targetRef) + '"]') : null;
            if (targetRef && !(target instanceof HTMLElement)) {
              throw new Error("Ref " + targetRef + " not found.");
            }
            const scroller = target ?? document.scrollingElement ?? document.documentElement;
            const viewport = target ? target.clientHeight : window.innerHeight;
            const delta = Math.round(viewport * pages);
            if (direction === "top") scroller.scrollTo(0, 0);
            else if (direction === "bottom") scroller.scrollTo(0, scroller.scrollHeight);
            else if (direction === "up") scroller.scrollBy(0, -delta);
            else scroller.scrollBy(0, delta);
          })()`,
          ),
        );

        return { text: `Scrolled ${direction}.`, page: page.id };
      }

      case "wait": {
        const page = resolvePage(chat, requestedPage);
        const waitFor = requiredStringArg(args, "for");

        if (waitFor === "loaded") {
          await act(page, signal, (contents) => waitForPageLoad(contents, signal));

          return { text: "Page finished loading.", page: page.id };
        }

        if (waitFor === "delay") {
          const delayMs = Math.min(MAX_WAIT_MS, Math.max(0, numberArg(args, "ms") ?? 0));

          await sleep(delayMs, undefined, { signal });

          return { text: `Waited ${delayMs} ms.`, page: page.id };
        }

        if (waitFor === "text") {
          const needle = requiredStringArg(args, "text");
          const gone = booleanArg(args, "gone");
          const timeoutMs = Math.min(
            MAX_WAIT_MS,
            Math.max(100, numberArg(args, "ms") ?? DEFAULT_TEXT_WAIT_MS),
          );
          await act(page, signal, (contents) =>
            evalInPage(
              contents,
              `new Promise((resolve, reject) => {
              const needle = ${JSON.stringify(needle)};
              const gone = ${JSON.stringify(gone)};
              const check = () => {
                const text = document.body ? document.body.innerText : "";
                return gone ? !text.includes(needle) : text.includes(needle);
              };
              if (check()) { resolve(true); return; }
              const timer = setTimeout(() => {
                observer.disconnect();
                reject(new Error("Timed out waiting for text."));
              }, ${JSON.stringify(timeoutMs)});
              const observer = new MutationObserver(() => {
                if (!check()) return;
                clearTimeout(timer);
                observer.disconnect();
                resolve(true);
              });
              observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
            })`,
            ),
          );

          return {
            text: gone ? `Text "${needle}" disappeared.` : `Text "${needle}" appeared.`,
            page: page.id,
          };
        }

        throw new Error(`Unsupported wait condition "${waitFor}".`);
      }

      case "console": {
        const page = resolvePage(chat, requestedPage);
        const consoleLines = page.surface.runtime.consoleLines;
        const limit = Math.min(200, Math.max(1, Math.trunc(numberArg(args, "limit") ?? 50)));
        const lines = consoleLines.slice(-limit);

        if (booleanArg(args, "clear")) consoleLines.length = 0;

        return {
          text: lines.length === 0 ? "(no console output)" : lines.join("\n"),
          page: page.id,
        };
      }

      case "capture": {
        const page = resolvePage(chat, requestedPage);
        const image = await act(page, signal, (contents) => capturePageRetrying(contents));

        if (image === undefined) throw new Error(`Page ${page.id} could not be captured.`);

        mkdirSync(captureDir, { recursive: true });
        const filePath = join(captureDir, `${page.id}-${Date.now()}.png`);

        writeFileSync(filePath, image.toPNG());

        return {
          text: `Captured page ${page.id}.`,
          page: page.id,
          image: filePath,
        };
      }

      case "evaluate": {
        const page = resolvePage(chat, requestedPage);
        const expression = requiredStringArg(args, "expression");
        const ref = stringArg(args, "ref");
        const script =
          ref === undefined
            ? `(${expression})`
            : `((node) => { if (!node) throw new Error("Ref " + ${JSON.stringify(ref)} + " not found."); return (${expression}); })(document.querySelector('[data-nyte-ref="' + CSS.escape(${JSON.stringify(ref)}) + '"]'))`;
        const value = await act(page, signal, (contents) => evalInPage(contents, script));

        return { text: formatResult(value), page: page.id };
      }

      default: {
        const _exhaustive: never = action;

        throw new Error(`Unsupported browser action: ${String(_exhaustive)}`);
      }
    }
  };

  return {
    act: handleBrowserAct,
    releaseAll() {
      for (const [chat, group] of chats) {
        for (const id of group.pages) {
          surfaces.release(agentSurface(chat, id), { kind: "session", session: chat });
        }
      }
      chats.clear();
    },
  };
}

export function startBrowserService(options: BrowserServiceOptions): BrowserServiceHandle {
  const stopController = new AbortController();
  const socketPath = join(options.nyteHome, "server", "nyte.sock");
  const pages = agentBrowserPages(options);

  void (async () => {
    let wait = FIRST_RETRY_MS;
    const { signal } = stopController;

    while (!signal.aborted) {
      const server = dial(socketPath, {
        browser: { "browser.act": pages.act },
      });

      try {
        await server.call("server.version", {}, { signal });
        wait = FIRST_RETRY_MS;
        const stream = server.watch("settings.watch", {}, { signal })[Symbol.asyncIterator]();

        while (!signal.aborted) {
          const step = await stream.next();

          if (step.done === true) break;
        }
      } catch {
        if (signal.aborted) break;
      } finally {
        server.close();
      }

      if (signal.aborted) break;
      await sleep(wait, undefined, { signal }).catch(() => undefined);
      wait = Math.min(wait * 2, LAST_RETRY_MS);
    }
  })();

  return {
    stop() {
      stopController.abort();
      pages.releaseAll();
    },
  };
}
