import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { BrowserWindow } from "electron";
import type { Event, InputEvent, WebContentsConsoleMessageEventParams } from "electron";
import type { ApiJSONObject, ServiceHandlers } from "@nyte-ai/sdk/server";
import { dial } from "@nyte-ai/sdk/server/node";
import { safeExternalUrl } from "./os-verbs.ts";

export interface BrowserServiceOptions {
  readonly nyteHome: string;
}

export interface BrowserServiceHandle {
  stop(): void;
}

interface BrowserPage {
  readonly id: string;
  readonly window: BrowserWindow;
  readonly consoleLines: string[];
}

interface ChatPages {
  readonly pages: Map<string, BrowserPage>;
  lastPageId: string | undefined;
}

type BrowserActHandler = ServiceHandlers<"browser">["browser.act"];
type Modifier = NonNullable<InputEvent["modifiers"]>[number];

const FIRST_RETRY_MS = 100;
const LAST_RETRY_MS = 5000;
const MAX_CONSOLE_LINES = 500;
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

  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function parseModifiers(keySpec: string): {
  readonly keyCode: string;
  readonly modifiers: Modifier[];
} {
  const parts = keySpec
    .split("+")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  const keyCode = parts.at(-1) ?? keySpec;
  const modifiers: Modifier[] = [];

  for (const token of parts.slice(0, -1)) {
    const normalized = token.toLowerCase();

    if (normalized === "meta" || normalized === "cmd" || normalized === "command") {
      modifiers.push("meta");
    } else if (normalized === "ctrl" || normalized === "control") {
      modifiers.push("control");
    } else if (normalized === "alt" || normalized === "option") {
      modifiers.push("alt");
    } else if (normalized === "shift") {
      modifiers.push("shift");
    }
  }

  return { keyCode, modifiers };
}

function formatResult(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === undefined) return "undefined";
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") {
    return String(value);
  }
  if (typeof value === "symbol") return value.toString();

  try {
    return JSON.stringify(value, null, 2) ?? "undefined";
  } catch {
    return "[unserializable]";
  }
}

async function evalInPage(page: BrowserPage, script: string): Promise<unknown> {
  return page.window.webContents.executeJavaScript(script, true);
}

async function takeSnapshot(page: BrowserPage, ref?: string): Promise<string> {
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

  const result = await evalInPage(page, script);

  return typeof result === "string" ? result : "";
}

async function waitForPageLoad(page: BrowserPage, signal: AbortSignal): Promise<void> {
  if (!page.window.webContents.isLoading()) return;

  await new Promise<void>((resolve, reject) => {
    const done = (): void => {
      page.window.webContents.off("did-stop-loading", done);
      signal.removeEventListener("abort", onAbort);
      resolve();
    };
    const onAbort = (): void => {
      page.window.webContents.off("did-stop-loading", done);
      reject(new Error("Wait aborted."));
    };

    page.window.webContents.once("did-stop-loading", done);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

async function focusRef(
  page: BrowserPage,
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
  const raw = await evalInPage(page, script);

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

export function startBrowserService(options: BrowserServiceOptions): BrowserServiceHandle {
  const stopController = new AbortController();
  const socketPath = join(options.nyteHome, "server", "nyte.sock");
  const captureDir = join(options.nyteHome, "cache", "browser");
  const chats = new Map<string, ChatPages>();
  let nextPageNumber = 1;

  const getChatPages = (chat: string): ChatPages => {
    const existing = chats.get(chat);

    if (existing !== undefined) return existing;
    const created: ChatPages = { pages: new Map(), lastPageId: undefined };

    chats.set(chat, created);

    return created;
  };

  const resolvePage = (chat: string, pageId?: string): BrowserPage => {
    const group = chats.get(chat);
    const id = pageId ?? group?.lastPageId;
    const page = id === undefined ? undefined : group?.pages.get(id);

    if (page === undefined || page.window.isDestroyed()) {
      throw new Error(
        pageId === undefined
          ? "No open browser page for this chat. Call open first."
          : `Browser page "${pageId}" was not found.`,
      );
    }

    return page;
  };

  const openPage = (chat: string): BrowserPage => {
    const group = getChatPages(chat);
    const id = `p${nextPageNumber}`;

    nextPageNumber += 1;

    const window = new BrowserWindow({
      width: 1280,
      height: 800,
      show: false,
      webPreferences: {
        partition: "persist:nyte-agent",
        sandbox: true,
        contextIsolation: true,
        backgroundThrottling: false,
      },
    });

    const consoleLines: string[] = [];

    window.webContents.on(
      "console-message",
      (details: Event<WebContentsConsoleMessageEventParams>) => {
        consoleLines.push(`[${details.level}] ${details.message}`);
        if (consoleLines.length > MAX_CONSOLE_LINES) {
          consoleLines.splice(0, consoleLines.length - MAX_CONSOLE_LINES);
        }
      },
    );

    window.on("closed", () => {
      group.pages.delete(id);
      if (group.lastPageId === id) {
        group.lastPageId = [...group.pages.keys()].at(-1);
      }
    });

    const page: BrowserPage = { id, window, consoleLines };

    group.pages.set(id, page);
    group.lastPageId = id;

    return page;
  };

  const handleBrowserAct: BrowserActHandler = async (params, answering) => {
    const { action, args, chat } = params;
    const requestedPage = stringArg(args, "page");

    switch (action) {
      case "open": {
        const url = safeExternalUrl(requiredStringArg(args, "url"));
        const page = openPage(chat);

        await page.window.loadURL(url);
        const snapshot = await takeSnapshot(page);
        const title = page.window.webContents.getTitle();
        const loadedUrl = page.window.webContents.getURL();

        return {
          text: `${title}\n${loadedUrl}\n\n${snapshot}`.trim(),
          page: page.id,
        };
      }

      case "snapshot": {
        const page = resolvePage(chat, requestedPage);
        const text = await takeSnapshot(page, stringArg(args, "ref"));

        return { text, page: page.id };
      }

      case "click": {
        const page = resolvePage(chat, requestedPage);
        const ref = requiredStringArg(args, "ref");
        const rawButton = stringArg(args, "button");
        const button = rawButton === "right" || rawButton === "middle" ? rawButton : "left";
        const clickCount = booleanArg(args, "double") ? 2 : 1;
        const point = await focusRef(page, ref);

        page.window.webContents.sendInputEvent({
          type: "mouseDown",
          x: point.x,
          y: point.y,
          button,
          clickCount,
        });
        page.window.webContents.sendInputEvent({
          type: "mouseUp",
          x: point.x,
          y: point.y,
          button,
          clickCount,
        });

        return { text: `Clicked ${ref}.`, page: page.id };
      }

      case "type": {
        const page = resolvePage(chat, requestedPage);
        const ref = requiredStringArg(args, "ref");
        const text = stringArg(args, "text") ?? "";
        const clear = booleanArg(args, "clear");
        const submit = booleanArg(args, "submit");

        await focusRef(page, ref);
        if (clear) {
          await evalInPage(
            page,
            `(() => {
              const el = document.querySelector('[data-nyte-ref="' + CSS.escape(${JSON.stringify(ref)}) + '"]');
              if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
                el.value = "";
                el.dispatchEvent(new Event("input", { bubbles: true }));
              }
            })()`,
          );
        }
        await page.window.webContents.insertText(text);
        if (submit) {
          page.window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Return" });
          page.window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Return" });
        }

        return { text: `Typed into ${ref}.`, page: page.id };
      }

      case "press": {
        const page = resolvePage(chat, requestedPage);
        const key = requiredStringArg(args, "key");
        const ref = stringArg(args, "ref");

        if (ref !== undefined) await focusRef(page, ref);
        const { keyCode, modifiers } = parseModifiers(key);

        page.window.webContents.sendInputEvent({ type: "keyDown", keyCode, modifiers });
        if (keyCode.length === 1 && modifiers.length === 0) {
          page.window.webContents.sendInputEvent({ type: "char", keyCode, modifiers });
        }
        page.window.webContents.sendInputEvent({ type: "keyUp", keyCode, modifiers });

        return { text: `Pressed ${key}.`, page: page.id };
      }

      case "scroll": {
        const page = resolvePage(chat, requestedPage);
        const direction = requiredStringArg(args, "direction");
        const ref = stringArg(args, "ref");
        const pages = Math.max(0.1, numberArg(args, "pages") ?? 1);

        await evalInPage(
          page,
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
        );

        return { text: `Scrolled ${direction}.`, page: page.id };
      }

      case "wait": {
        const page = resolvePage(chat, requestedPage);
        const waitFor = requiredStringArg(args, "for");

        if (waitFor === "loaded") {
          await waitForPageLoad(page, answering.signal);

          return { text: "Page finished loading.", page: page.id };
        }

        if (waitFor === "delay") {
          const delayMs = Math.min(MAX_WAIT_MS, Math.max(0, numberArg(args, "ms") ?? 0));

          await sleep(delayMs, undefined, { signal: answering.signal });

          return { text: `Waited ${delayMs} ms.`, page: page.id };
        }

        if (waitFor === "text") {
          const needle = requiredStringArg(args, "text");
          const gone = booleanArg(args, "gone");
          const timeoutMs = Math.min(
            MAX_WAIT_MS,
            Math.max(100, numberArg(args, "ms") ?? DEFAULT_TEXT_WAIT_MS),
          );
          const matched = await evalInPage(
            page,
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
          );

          return {
            text:
              matched === true
                ? gone
                  ? `Text "${needle}" disappeared.`
                  : `Text "${needle}" appeared.`
                : `Finished waiting for "${needle}".`,
            page: page.id,
          };
        }

        throw new Error(`Unsupported wait condition "${waitFor}".`);
      }

      case "console": {
        const page = resolvePage(chat, requestedPage);
        const limit = Math.min(200, Math.max(1, Math.trunc(numberArg(args, "limit") ?? 50)));
        const lines = page.consoleLines.slice(-limit);

        if (booleanArg(args, "clear")) page.consoleLines.length = 0;

        return {
          text: lines.length === 0 ? "(no console output)" : lines.join("\n"),
          page: page.id,
        };
      }

      case "capture": {
        const page = resolvePage(chat, requestedPage);
        const image = await page.window.webContents.capturePage();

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
        const value = await evalInPage(page, script);

        return { text: formatResult(value), page: page.id };
      }

      default: {
        const _exhaustive: never = action;

        throw new Error(`Unsupported browser action: ${String(_exhaustive)}`);
      }
    }
  };

  void (async () => {
    let wait = FIRST_RETRY_MS;
    const { signal } = stopController;

    while (!signal.aborted) {
      const server = dial(socketPath, {
        browser: { "browser.act": handleBrowserAct },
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
      for (const group of chats.values()) {
        for (const page of group.pages.values()) {
          if (!page.window.isDestroyed()) page.window.destroy();
        }
        group.pages.clear();
      }
      chats.clear();
    },
  };
}
