// Sample data for the code-* scenes: the files behind the "Fix reconnect backoff" chat, what a language server says
// about them, and stand-ins for what the desktop app gives a page (the Nyte Code bridge, a browser, a terminal lane).
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { base, bridge, chatPane, desk, NYTE, withServer } from "../sample.mjs";

export const BACKOFF = "src/connect/backoff.ts";
export const SOCKET = "src/connect/socket.ts";

export const TEXT = {
  [BACKOFF]: `import type { Clock } from "./clock.ts";

export interface BackoffOptions {
  readonly first: number;
  readonly most: number;
  readonly jitter: number;
}

export const DEFAULTS: BackoffOptions = { first: 250, most: 30_000, jitter: 0.2 };

/** Waits longer after each failure, up to a limit. */
export class Backoff {
  private wait: number;

  constructor(
    private readonly clock: Clock,
    private readonly options: BackoffOptions = DEFAULTS,
  ) {
    this.wait = options.first;
  }

  next(): number {
    const { most, jitter } = this.options;
    const spread = 1 + (this.clock.random() - 0.5) * jitter;
    const delay = Math.min(this.wait, most) * spread;

    this.wait = Math.min(this.wait * 2, most);
    return Math.round(delay);
  }

  reset(): void {
    this.wait = this.options.first;
  }
}

export function backoff(clock: Clock, options?: Partial<BackoffOptions>): Backoff {
  return new Backoff(clock, { ...DEFAULTS, ...options });
}
`,
  [SOCKET]: `import { backoff } from "./backoff.ts";
import type { Clock } from "./clock.ts";

export class Socket {
  private readonly retry;
  private socket: WebSocket | undefined;

  constructor(
    private readonly url: string,
    private readonly clock: Clock,
  ) {
    this.retry = backoff(clock);
  }

  open(): void {
    this.socket = new WebSocket(this.url);
    this.socket.addEventListener("open", () => this.retry.reset());
    this.socket.addEventListener("close", () => this.reconnect());
  }

  wake(): void {
    this.retry.reset();
    this.open();
  }

  private reconnect(): void {
    this.clock.after(this.retry.next(), () => this.open());
  }
}
`,
  "src/connect/clock.ts": `export interface Clock {
  now(): number;
  random(): number;
  after(ms: number, run: () => void): () => void;
}

export const systemClock: Clock = {
  now: () => Date.now(),
  random: () => Math.random(),
  after: (ms, run) => {
    const timer = setTimeout(run, ms);
    return () => clearTimeout(timer);
  },
};
`,
  "src/connect/backoff.test.ts": `import { expect, test } from "vitest";
import { backoff } from "./backoff.ts";
import { testClock } from "../testing/clock.ts";

test("doubles up to the limit", () => {
  const retry = backoff(testClock());

  expect(retry.next()).toBe(250);
  expect(retry.next()).toBe(500);
});

test("starts over after a reset", () => {
  const retry = backoff(testClock());

  retry.next();
  retry.reset();
  expect(retry.next()).toBe(250);
});
`,
  "docs/reconnect.md": `# Reconnecting

The client opens one socket to the server and keeps it open.

## Backoff

After a drop it waits 250 ms, then doubles the wait up to 30 s. Each wait moves by up to 10% either way, so clients do not return together.

- A connection that opens resets the wait.
- Waking the machine resets it too.

The timing is in [backoff.ts](../src/connect/backoff.ts). See [RFC 6455](https://www.rfc-editor.org/rfc/rfc6455) for close codes.
`,
};

/** The files the chat's agent edited, as they were before. */
export const BEFORE = {
  [SOCKET]: `import type { Clock } from "./clock.ts";

const RETRY_MS = 1000;

export class Socket {
  private socket: WebSocket | undefined;

  constructor(
    private readonly url: string,
    private readonly clock: Clock,
  ) {}

  open(): void {
    this.socket = new WebSocket(this.url);
    this.socket.addEventListener("close", () => this.reconnect());
  }

  wake(): void {
    this.open();
  }

  private reconnect(): void {
    this.clock.after(RETRY_MS, () => this.open());
  }
}
`,
  "docs/reconnect.md": TEXT["docs/reconnect.md"].replace("After a drop it waits 250 ms, then doubles the wait up to 30 s. Each wait moves by up to 10% either way, so clients do not return together.", "After a drop it waits one second and tries again."),
};

export const PATCH = `diff --git a/src/connect/socket.ts b/src/connect/socket.ts
index 1f0c2aa..8d92b41 100644
--- a/src/connect/socket.ts
+++ b/src/connect/socket.ts
@@ -1,25 +1,29 @@
+import { backoff } from "./backoff.ts";
 import type { Clock } from "./clock.ts";
 
-const RETRY_MS = 1000;
-
 export class Socket {
+  private readonly retry;
   private socket: WebSocket | undefined;
 
   constructor(
     private readonly url: string,
     private readonly clock: Clock,
-  ) {}
+  ) {
+    this.retry = backoff(clock);
+  }
 
   open(): void {
     this.socket = new WebSocket(this.url);
+    this.socket.addEventListener("open", () => this.retry.reset());
     this.socket.addEventListener("close", () => this.reconnect());
   }
 
   wake(): void {
+    this.retry.reset();
     this.open();
   }
 
   private reconnect(): void {
-    this.clock.after(RETRY_MS, () => this.open());
+    this.clock.after(this.retry.next(), () => this.open());
   }
 }
`;

export const FILES = [
  ".gitignore",
  "README.md",
  "docs/reconnect.md",
  "package.json",
  "src/connect/backoff.test.ts",
  BACKOFF,
  "src/connect/clock.ts",
  "src/connect/index.ts",
  SOCKET,
  "src/server/broker.ts",
  "src/server/handler.ts",
  "src/testing/clock.ts",
  "src/view/status.tsx",
  "tsconfig.json",
];

export const REPOSITORY = { root: NYTE, head: "8f2c41d", branch: "sam/backoff", upstream: { name: "origin/sam/backoff", ahead: 0, behind: 0 } };

export const changed = (path, status, rest = {}) => ({ id: `file_${path}`, path, status, ...rest });

export const CHANGES = [
  changed("docs/reconnect.md", "modified"),
  changed("src/connect/backoff.test.ts", "untracked"),
  changed(BACKOFF, "added"),
  changed(SOCKET, "modified"),
];

/** The nth place some words sit in a file, as a language server gives it. */
export const span = (path, words, nth = 0) => {
  const text = TEXT[path];
  let from = -1;
  for (let count = 0; count <= nth; count += 1) from = text.indexOf(words, from + 1);
  if (from === -1) throw new Error(`${path} has no "${words}"`);
  const point = (offset) => {
    const lines = text.slice(0, offset).split("\n");
    return { line: lines.length - 1, character: lines.at(-1).length };
  };
  return { start: point(from), end: point(from + words.length) };
};

export const place = (path, words, nth) => ({ uri: `file://${NYTE}/${path}`, range: span(path, words, nth) });

const KIND = { class: 5, method: 6, property: 7, constructor: 9, interface: 11, function: 12, constant: 14 };
const symbol = (path, name, kind, body, nth = 0, children = []) => ({
  name,
  kind: KIND[kind],
  range: { start: span(path, body, nth).start, end: span(path, body, nth).end },
  selectionRange: span(path, body, nth),
  children,
});

const until = (path, one, end) => ({ ...one, range: { start: one.range.start, end: span(path, end).end } });

export const SYMBOLS = [
  symbol(BACKOFF, "BackoffOptions", "interface", "BackoffOptions", 0, [
    symbol(BACKOFF, "first", "property", "first", 0),
    symbol(BACKOFF, "most", "property", "most", 0),
    symbol(BACKOFF, "jitter", "property", "jitter", 0),
  ]),
  symbol(BACKOFF, "DEFAULTS", "constant", "DEFAULTS"),
  until(
    BACKOFF,
    symbol(BACKOFF, "Backoff", "class", "Backoff {", 0, [
      symbol(BACKOFF, "wait", "property", "wait: number"),
      symbol(BACKOFF, "constructor", "constructor", "constructor"),
      until(BACKOFF, symbol(BACKOFF, "next", "method", "next()"), "return Math.round(delay);\n  }"),
      until(BACKOFF, symbol(BACKOFF, "reset", "method", "reset()"), "this.wait = this.options.first;\n  }"),
    ]),
    "this.wait = this.options.first;\n  }\n}",
  ),
  symbol(BACKOFF, "backoff", "function", "backoff("),
];

const SOCKET_SYMBOLS = [
  until(
    SOCKET,
    symbol(SOCKET, "Socket", "class", "Socket {", 0, [
      symbol(SOCKET, "retry", "property", "retry;"),
      symbol(SOCKET, "socket", "property", "socket:"),
      until(SOCKET, symbol(SOCKET, "constructor", "constructor", "constructor"), "this.retry = backoff(clock);\n  }"),
      until(SOCKET, symbol(SOCKET, "open", "method", "open()"), "this.reconnect());\n  }"),
      until(SOCKET, symbol(SOCKET, "wake", "method", "wake()"), "    this.open();\n  }"),
      until(SOCKET, symbol(SOCKET, "reconnect", "method", "reconnect(): void"), "() => this.open());\n  }"),
    ]),
    "() => this.open());\n  }\n}",
  ),
];

/** What a language server says, by request. A request with no answer never settles. */
export const language = (answers = {}) => [
  ...("textDocument/documentSymbol" in answers ? [] : [[BACKOFF, SYMBOLS], [SOCKET, SOCKET_SYMBOLS]].map(([path, result]) => ({ when: { method: "textDocument/documentSymbol", path }, value: { result } }))),
  ...Object.entries({
    "textDocument/documentSymbol": [],
    "textDocument/documentHighlight": [],
    "textDocument/linkedEditingRange": null,
    ...answers,
  }).map(([method, result]) => ({ when: { method }, value: typeof result === "object" && result !== null && "error" in result ? result : { result } })),
];

const opened = (path) => ({ version: 1, text: TEXT[path], disk: "present" });
const byPath = (make) => Object.keys(TEXT).map((path) => ({ when: { path }, value: make(path) }));

export const READY = { servers: [{ name: "typescript-language-server", root: NYTE, state: "ready" }] };

export const watch = {
  "documents.open": byPath(opened),
  "files.watch": { cursor: "1", root: NYTE, files: FILES, ignored: ["node_modules/"] },
  "git.watch": { cursor: "1", repository: REPOSITORY, files: CHANGES },
  "language.diagnostics": { diagnostics: [] },
  "review.watch": { files: [] },
};

export const call = {
  "documents.read": byPath(opened),
  "documents.change": { version: 2 },
  "documents.save": { cursor: "2", version: "saved" },
  "files.list": { files: FILES, ignored: ["node_modules/"] },
  "files.read": byPath((path) => ({ text: TEXT[path], size: TEXT[path].length, version: "1" })),
  "language.request": language(),
  "language.tokens": { types: [], modifiers: [], data: [] },
  "language.status": READY,
  "chats.list": { chats: [], more: false },
  "chats.mark_read": {},
};

export const codeServer = (changes = {}) => withServer({ ...changes, watch: { ...watch, ...changes.watch }, call: { ...call, ...changes.call } });

/** Runs in the page before the app does. Everything it is given is plain data. */
function standIn({ code, browser, terminal, streams = {}, fails = {} }) {
  const kit = (window.kit = { hear: new Set(), commands: new Set() });

  // A stream that says several things, and may then end or fail. connect.ts gives a stream one value.
  const steps = Object.getPrototypeOf(Object.getPrototypeOf((async function* () {})()));
  const { next } = steps;
  const queues = new WeakMap();
  steps.next = async function (value) {
    const queue = queues.get(this);
    if (queue === undefined) {
      const step = await next.call(this, value);
      if (step.value?.kitStream === undefined) return step;
      queues.set(this, { ...step.value, kitStream: [...step.value.kitStream] });
      return this.next();
    }
    if (queue.kitStream.length > 0) return { done: false, value: queue.kitStream.shift() };
    if (queue.fails !== undefined) throw new Error(queue.fails);
    return queue.ends ? { done: true, value: undefined } : next.call(this, value);
  };
  for (const [method, stream] of Object.entries(streams)) window.nyteScene.watch[method] = stream;
  for (const [method, message] of Object.entries(fails)) window.nyteScene.watch[method] = { kitStream: [], fails: message };

  if (code === true) {
    const quiet = () => () => undefined;
    window.nyteCode = {
      open: () => undefined,
      openNyte: () => undefined,
      openFolder: () => Promise.resolve(null),
      onCommand: (listener) => (kit.commands.add(listener), () => kit.commands.delete(listener)),
      onOpenFile: quiet,
      closing: () => false,
      windows: {
        dragMove: () => undefined,
        dragCancel: () => undefined,
        commitDrop: () => Promise.resolve({ outcome: "cancelled" }),
        closeWindow: () => undefined,
        newWindow: () => undefined,
        onDragHover: quiet,
        onAcceptTab: quiet,
      },
    };
  }

  if (browser !== undefined) {
    const { surface, state, history = [], html = "", find = { active: 0, total: 0 }, openFails } = browser;
    kit.state = state;
    kit.say = (event) => {
      for (const listener of kit.hear) listener({ surface, ...event });
    };
    kit.change = (change) => {
      kit.state = { ...kit.state, ...change };
      kit.say({ kind: "browser_changed", state: kit.state });
      return Promise.resolve();
    };
    const done = () => Promise.resolve();
    window.nyteBrowser = {
      open: () => (openFails === undefined ? Promise.resolve(kit.state) : Promise.reject(new Error(openFails))),
      navigate: done,
      menu: () => Promise.resolve(kit.menu),
      perform: done,
      close: done,
      design: ({ change }) =>
        kit.change({
          design:
            change.kind === "view"
              ? { ...kit.state.design, views: { ...kit.state.design.views, [change.view]: change.shown } }
              : { ...kit.state.design, on: change.kind === "on" },
        }),
      share: ({ shared }) => kit.change({ shared }),
      emulate: ({ emulation }) => kit.change({ emulation }),
      excerpt: () => Promise.reject(new Error("The page has no image to capture")),
      find: () => Promise.resolve(find),
      cancelDownload: done,
      login: done,
      history: () => Promise.resolve(history),
      forgetHistory: done,
      shield: done,
      focusWindow: () => undefined,
      guests: () => Promise.resolve([{ surface, partition: "persist:browser", generation: 0, painting: false }]),
      attach: done,
      setShown: () => undefined,
      onEvent: (listener) => (kit.hear.add(listener), () => kit.hear.delete(listener)),
    };
    // Electron draws the page in a webview. Here it holds the page's own markup.
    new MutationObserver(() => {
      for (const view of document.querySelectorAll("webview:empty")) view.innerHTML = html;
    }).observe(document, { childList: true, subtree: true });
  }

  if (terminal !== undefined) {
    if (terminal.broken === true) WebAssembly.instantiate = WebAssembly.instantiateStreaming = WebAssembly.compile = WebAssembly.compileStreaming = () => Promise.reject(new Error("The terminal's drawing code couldn't load."));
    const text = new TextEncoder();
    const frame = (type, size, fill, tail = new Uint8Array()) => {
      const out = new Uint8Array(size + tail.length);
      out[0] = type;
      fill?.(new DataView(out.buffer), out);
      out.set(tail, size);
      return out.buffer;
    };
    window.WebSocket = class extends EventTarget {
      static OPEN = 1;
      readyState = 1;
      constructor() {
        super();
        kit.socket = this;
        setTimeout(() => this.dispatchEvent(new Event("open")));
      }
      say(data) {
        this.dispatchEvent(new MessageEvent("message", { data }));
      }
      send(data) {
        if (data[0] === 0x01) {
          this.say(frame(0x81, 1));
          if (terminal.reset === true) return void setTimeout(() => this.close(4012), 100);
          if (terminal.owner !== undefined) this.size(96, 28, 2, terminal.owner);
          this.start();
        } else if (data[0] === 0x12 && terminal.owner === undefined) {
          const view = new DataView(data.buffer, data.byteOffset);
          this.size(view.getUint16(1, true), view.getUint16(3, true), 3, "This Mac");
        }
      }
      size(columns, rows, flags, name) {
        this.say(frame(0x12, 6, (view, out) => (view.setUint16(1, columns, true), view.setUint16(3, rows, true), (out[5] = flags)), text.encode(name)));
      }
      start() {
        setTimeout(() => {
          this.at = -1;
          this.write(terminal.output ?? "");
          if (terminal.exit !== undefined)
            this.say(frame(0x13, 14, (view, out) => ((out[1] = terminal.exit === null ? 0 : 1), view.setInt32(2, terminal.exit ?? 0, true))));
        }, 150);
      }
      write(words) {
        const bytes = text.encode(words);
        this.say(frame(0x11, 9, (view) => view.setBigInt64(1, BigInt(this.at), true), bytes));
        this.at += bytes.length;
      }
      close(code = 1000) {
        if (this.readyState === 3) return;
        this.readyState = 3;
        this.dispatchEvent(Object.assign(new Event("close"), { code }));
      }
    };
  }
}

const shown = async (page) => {
  await page.waitForFunction(() => document.querySelector("#root")?.childElementCount > 0 && !document.documentElement.hasAttribute("data-splash"));
  await page.waitForTimeout(350);
};

/** Starts the page again with the stand-ins it asks for, then takes the steps. */
export const standing =
  (needs, steps) =>
  async (page) => {
    await page.addInitScript(standIn, needs);
    await page.reload();
    await shown(page);
    await steps?.(page);
  };

export const address = (tab, rest = {}) =>
  `code.html?${new URLSearchParams({ folder: NYTE, ...(tab === undefined ? {} : { tab: JSON.stringify(typeof tab === "string" ? { kind: "file", path: tab } : tab) }), ...rest })}`;

/** A Nyte Code window with this tab in front. */
export const codeWindow = ({ tab = BACKOFF, server = {}, steps, needs = {}, query, ...rest }) => ({
  ...base,
  bridge,
  page: address(tab ?? undefined, query),
  server: codeServer(server),
  steps: standing({ code: true, ...needs }, steps),
  ...rest,
  storage: { [`nyte:code:explorer-open:${NYTE}`]: ["src/", "src/connect/"], ...rest.storage },
});

/** Puts the caret in some words of the open file, one-based line. */
export const caret = async (page, line, words, options = {}) => {
  const target = page.locator(`[data-line="${String(line)}"]`).first();
  await target.waitFor();
  const box = await target.evaluate((element, { words, nth = 0, inside = 1 }) => {
    let from = -1;
    for (let count = 0; count <= nth; count += 1) from = element.textContent.indexOf(words, from + 1);
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let left = from + inside;
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      if (left <= node.data.length) {
        const range = document.createRange();
        range.setStart(node, left);
        range.setEnd(node, left);
        const { left: x, top, height } = range.getBoundingClientRect();
        return { x, y: top + height / 2 };
      }
      left -= node.data.length;
    }
    throw new Error(`no ${words}`);
  }, { words, ...options });
  if (options.hover === true) await page.mouse.move(box.x + 1, box.y);
  else await page.mouse.click(box.x + 1, box.y, { modifiers: options.modifiers, button: options.button });
  await page.waitForTimeout(options.wait ?? 120);
};

export const button = (name, exact = true) => (page) => page.getByRole("button", { name, exact });
export const item = (name, exact = true) => (page) => page.getByRole("menuitem", { name, exact });
export const press = (...keys) => async (page) => {
  for (const key of keys) await page.keyboard.press(key);
};

/** Makes some calls fail as the server refuses them, with a code the app reads. Call it once the page is up. */
export const refuse = (page, errors) =>
  page.evaluate(
    async ([asset, errors]) => {
      const ServerError = Object.values(await import(asset)).find((one) => typeof one === "function" && one.name === "ServerError");
      for (const [method, [code, message]] of Object.entries(errors))
        window.nyteScene.call[method] = { then: (_, reject) => reject(new ServerError(code, message)) };
    },
    [errorAsset(), errors],
  );

const ASSETS = resolve(import.meta.dirname, "../app/assets");
const errorAsset = () => `/assets/${readdirSync(ASSETS).find((name) => name.endsWith(".js") && readFileSync(resolve(ASSETS, name), "utf8").includes("var ServerError = class"))}`;

/** A stream that says these and, with \`ends\`, stops. */
export const stream = (values, rest = {}) => ({ kitStream: values, ...rest });

const ESC = "\u001b[";
const prompt = (command) => `${ESC}1;34mnyte${ESC}0m ${ESC}35msam/backoff${ESC}0m ${ESC}32m❯${ESC}0m ${command}\r\n`;

/** What a shell in the folder has printed. */
export const SHELL = [
  prompt("pnpm --dir packages/sdk test backoff"),
  "\r\n",
  ` ${ESC}1;36mRUN${ESC}0m  v4.0.4 ${ESC}90m/Users/sam/Developer/nyte${ESC}0m\r\n`,
  "\r\n",
  ` ${ESC}32m✓${ESC}0m src/connect/backoff.test.ts ${ESC}2m(2 tests)${ESC}0m ${ESC}32m4ms${ESC}0m\r\n`,
  "\r\n",
  ` ${ESC}2m Test Files ${ESC}0m ${ESC}1;32m1 passed${ESC}0m (1)\r\n`,
  ` ${ESC}2m      Tests ${ESC}0m ${ESC}1;32m2 passed${ESC}0m (2)\r\n`,
  ` ${ESC}2m   Duration ${ESC}0m 212ms\r\n`,
  "\r\n",
  prompt("git push").trimEnd(),
  "\r\nremote: Create a pull request for 'sam/backoff' on GitHub by visiting:\r\nremote:      https://github.com/nyte/nyte/pull/new/sam/backoff\r\n",
  prompt("").trimEnd(),
  " ",
].join("");

export const SHELLS = {
  "terminals.start": { cursor: "1" },
  "terminals.connect": { ticket: "AAAAAAAAAAAAAAAAAAAAAA", expires: "2026-01-01T12:05:00Z" },
  "terminals.write": {},
  "terminals.stop": {},
  "terminals.remove": {},
};

/** A tab in the main window's workbench, as a desk keeps it. */
export const benchTab = (id, kind, state, refs) => ({ id, kind, ...(state === undefined ? {} : { state }), ...(refs === undefined ? {} : { refs }) });

/** The main window beside the "Fix reconnect backoff" chat, with these workbench tabs and the first in front. */
export const mainWindow = ({ tabs = [], server: changes = {}, needs = {}, steps, open = tabs.length > 0, ...rest }) => {
  const { desks } = desk(chatPane("chat_retry"));
  const pane = ({ id, slot = id }) => ({ kind: "pane", id: slot, content: slot });
  const benches = tabs.length === 0 ? [] : [{ folder: NYTE, tabs, layout: { root: tabs.length === 1 ? pane(tabs[0]) : { kind: "stack", id: "stack_1", active: tabs[0].slot ?? tabs[0].id, panes: tabs.map(pane) } } }];
  return {
    ...base,
    bridge: { ...bridge, nyteCode: {}, ...(needs.browser === undefined ? {} : { nyteBrowser: { guests: [] } }) },
    server: codeServer({ ...changes, watch: { "desks.watch": { desks: [{ ...desks[0], benches }] }, ...changes.watch }, call: { "files.stat": { exists: false }, ...changes.call } }),
    steps: standing(needs, async (page) => {
      if (open) await page.getByRole("button", { name: "Open workbench panel" }).first().click();
      await page.waitForTimeout(400);
      await steps?.(page);
    }),
    actions: {},
    ...rest,
  };
};
