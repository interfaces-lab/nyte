// Sample data for the workbench: the repository behind "Fix reconnect backoff", its files, and helpers its scenes share.
import { crc32, deflateSync } from "node:zlib";
import { ago, base, chatPane, CHATS, desk, NYTE, RETRY, withServer } from "../sample.mjs";

const BACKOFF = `import { randomJitter } from "./jitter.ts";

const FIRST_WAIT_MS = 250;
const LONGEST_WAIT_MS = 30_000;

export interface Backoff {
  readonly wait: () => number;
  readonly reset: () => void;
}

/** Waits double after each failure, up to 30 seconds. */
export function createBackoff(jitter = randomJitter): Backoff {
  let failures = 0;

  return {
    wait: () => {
      const wait = Math.min(LONGEST_WAIT_MS, FIRST_WAIT_MS * 2 ** failures);

      failures += 1;

      return jitter(wait);
    },
    reset: () => {
      failures = 0;
    },
  };
}
`;

const BACKOFF_TEST = `import { expect, test } from "vitest";
import { createBackoff } from "./backoff.ts";

const steady = (wait: number): number => wait;

test("doubles up to thirty seconds", () => {
  const backoff = createBackoff(steady);
  const waits = Array.from({ length: 9 }, () => backoff.wait());

  expect(waits.slice(0, 3)).toEqual([250, 500, 1000]);
  expect(waits.at(-1)).toBe(30_000);
});

test("starts over after a reset", () => {
  const backoff = createBackoff(steady);

  backoff.wait();
  backoff.wait();
  backoff.reset();

  expect(backoff.wait()).toBe(250);
});
`;

const socket = ({ imports, field, close, wake }) => `${imports}import type { Dial, Socket } from "./dial.ts";
import { listenerSet } from "./listener-set.ts";

export interface SocketOptions {
  readonly url: string;
  readonly dial: Dial;
  readonly onMessage: (text: string) => void;
}

/** Keeps one socket open to the server, and dials again when it drops. */
export function keepSocket(options: SocketOptions) {
  const listeners = listenerSet();
  let socket: Socket | undefined;
  let closed = false;
${field}
  const notify = (): void => {
    listeners.notify();
  };

  const open = async (): Promise<void> => {
    if (closed) return;

    socket = await options.dial(options.url);
    socket.onMessage = options.onMessage;
    socket.onClose = lost;
    notify();
  };

  const lost = (): void => {
    socket = undefined;
    notify();
${close}
  };

${wake}
  return {
    open,
    wake,
    send: (text: string): boolean => socket?.send(text) ?? false,
    subscribe: listeners.subscribe,
    close: (): void => {
      closed = true;
      socket?.close();
    },
  };
}
`;

const SOCKET = {
  old: socket({
    imports: "",
    field: "",
    close: "    void open();",
    wake: `  const wake = (): void => {
    if (socket === undefined) void open();
  };
`,
  }),
  new: socket({
    imports: 'import { createBackoff } from "./backoff.ts";\n',
    field: "  let timer: ReturnType<typeof setTimeout> | undefined;\n  const backoff = createBackoff();\n",
    close: "    timer = setTimeout(() => void open(), backoff.wait());",
    wake: `  const wake = (): void => {
    clearTimeout(timer);
    backoff.reset();
    if (socket === undefined) void open();
  };
`,
  }),
};

const RETRY_TIMER = `const RETRY_MS = 1000;

export function retryLater(run: () => void): () => void {
  const timer = setTimeout(run, RETRY_MS);

  return () => clearTimeout(timer);
}
`;

const guide = (body) => `# Reconnecting

The desktop app keeps one socket open to its server.

${body}
See [the connection guide](./connection.md) for pairing.
`;

const GUIDE = {
  old: guide(`## When the socket drops

The app dials again at once.
`),
  new: guide(`## When the socket drops

The app waits before it dials again. Each failure doubles the wait.

| Failure | Wait |
| --- | --- |
| First | 250 ms |
| Second | 500 ms |
| Eighth and later | 30 s |

- [x] Add jitter, so a fleet does not dial together
- [ ] Show the wait in the sidebar

## After sleep

Waking the machine resets the wait:

\`\`\`ts
backoff.reset();
\`\`\`
`),
};

/** The changed files, as they were and as they are. */
export const EDITS = {
  "connect/backoff.test.ts": { status: "untracked", new: BACKOFF_TEST },
  "connect/backoff.ts": { status: "added", index: "added", new: BACKOFF },
  "connect/retry-timer.ts": { status: "deleted", worktree: "deleted", old: RETRY_TIMER },
  "connect/socket.ts": { status: "modified", index: "modified", worktree: "modified", ...SOCKET },
  "docs/reconnect.md": { status: "modified", worktree: "modified", ...GUIDE },
};

const EVENTS = ["chat.created", "chat.renamed", "chat.archived", "chat.deleted", "run.started", "run.finished", "run.failed", "step.started", "step.finished", "inbox.added", "inbox.moved", "inbox.removed", "question.asked", "question.answered", "approval.asked", "approval.answered", "terminal.started", "terminal.output", "terminal.exited", "files.changed", "git.changed", "models.changed", "accounts.changed", "settings.changed", "skills.changed", "commands.changed", "canvas.drawn", "canvas.moved", "desk.changed", "bench.changed", "device.paired", "device.removed"];
const events = (before, after) => `/** Everything the server sends, by name. */
export const EVENTS = [
${before}${EVENTS.map((name) => `  "${name}",\n`).join("")}${after}] as const;

export type EventName = (typeof EVENTS)[number];
`;

/** A longer file, edited at both ends, with more unchanged lines between than one press shows. */
export const LONG_EDIT = { status: "modified", worktree: "modified", old: events("", ""), new: events('  "socket.opened",\n', '  "socket.retried",\n') };

const lines = (text) => (text === undefined ? [] : text.split("\n").slice(0, -1));

/** Each line with its mark, by longest common subsequence. */
function compare(before, after) {
  const table = Array.from({ length: before.length + 1 }, () => new Array(after.length + 1).fill(0));
  for (let a = before.length - 1; a >= 0; a -= 1)
    for (let b = after.length - 1; b >= 0; b -= 1)
      table[a][b] = before[a] === after[b] ? table[a + 1][b + 1] + 1 : Math.max(table[a + 1][b], table[a][b + 1]);
  const all = [];
  let [a, b] = [0, 0];
  while (a < before.length || b < after.length) {
    if (a < before.length && b < after.length && before[a] === after[b]) {
      all.push({ mark: " ", text: before[a], a, b });
      a += 1;
      b += 1;
    } else if (b >= after.length || (a < before.length && table[a + 1][b] >= table[a][b + 1])) {
      all.push({ mark: "-", text: before[a], a, b });
      a += 1;
    } else {
      all.push({ mark: "+", text: after[b], a, b });
      b += 1;
    }
  }
  return all;
}

/** One file's patch, as Git writes it, with its counts. */
export function change(path, { status, old, new: next }) {
  const all = compare(lines(old), lines(next));
  const hunks = [];
  for (const [index, line] of all.entries()) {
    if (line.mark === " ") continue;
    const last = hunks.at(-1);
    if (last !== undefined && index - last.end <= 6) last.end = index;
    else hunks.push({ start: index, end: index });
  }
  const body = hunks.map(({ start, end }) => {
    const part = all.slice(Math.max(0, start - 3), end + 4);
    const count = (mark) => part.filter((line) => line.mark !== mark).length;
    const from = old === undefined ? 0 : part[0].a + 1;
    const to = next === undefined ? 0 : part[0].b + 1;
    return `@@ -${from},${count("+")} +${to},${count("-")} @@\n${part.map((line) => `${line.mark}${line.text}\n`).join("")}`;
  });
  const mode = old === undefined ? "new file mode 100644\n" : next === undefined ? "deleted file mode 100644\n" : "";
  return {
    path,
    status: status === "untracked" ? "added" : status,
    ...(status === "untracked" ? { untracked: true } : {}),
    id: `blob_${path}`,
    added: all.filter((line) => line.mark === "+").length,
    removed: all.filter((line) => line.mark === "-").length,
    patch: `diff --git a/${path} b/${path}\n${mode}--- ${old === undefined ? "/dev/null" : `a/${path}`}\n+++ ${next === undefined ? "/dev/null" : `b/${path}`}\n${body.join("")}`,
  };
}

export const CHANGES = Object.entries(EDITS).map(([path, edit]) => change(path, edit));

const counts = ({ patch: _, ...rest }) => rest;

/** Answers for the diffs of these changes. */
export const diffs = (changes) => ({
  "git.changes": { files: changes.map(counts) },
  "git.patches": { patches: changes },
  "git.file": Object.entries({ ...EDITS, "connect/events.ts": LONG_EDIT }).map(([path, edit]) => ({ when: { path }, value: { old: { text: edit.old ?? "" }, new: { text: edit.new ?? "" } } })),
});

export const BRANCH = { root: NYTE, head: "a41c0de9f27b6d1c", branch: "backoff", upstream: { name: "origin/backoff", ahead: 2, behind: 1 } };

export const status = (rest = {}) => ({
  cursor: "12",
  repository: BRANCH,
  files: Object.entries(EDITS).map(([path, { status: kind, index, worktree }]) => ({
    id: `blob_${path}`,
    path,
    status: kind,
    ...(index === undefined ? {} : { index }),
    ...(worktree === undefined ? {} : { worktree }),
  })),
  ...rest,
});

export const COMMITS = [
  ["a41c0de9f27b6d1c", "Keep one socket per server", "Sam Ito", 60],
  ["5d20b7e41c9ad3f8", "Move dialing out of the window", "Sam Ito", 190],
  ["e93f6a07b8d25c14", "Name the listener set", "Ana Ruiz", 1500],
  ["17bc48d6e0fa9253", "Close sockets on quit", "Sam Ito", 1620],
  ["c8052ef1a7643bd9", "Add a guide to reconnecting", "Ana Ruiz", 3000],
].map(([id, subject, author, minutes], index, all) => ({
  id,
  parents: [all[index + 1]?.[0] ?? "0f4d2b9c6e8a1735"],
  author,
  email: `${author.split(" ")[0].toLowerCase()}@example.com`,
  time: Date.parse(ago(minutes)) / 1000,
  subject,
}));

/** The files on disk that are not part of the change. */
export const FILES = {
  "README.md": "# Nyte\n\nAn agent multiplexer and coding harness.\n",
  "package.json": `{
  "name": "nyte",
  "private": true,
  "type": "module",
  "scripts": {
    "check": "nyte-check",
    "test": "vitest run"
  }
}
`,
  "connect/dial.ts": `export interface Socket {
  onMessage: (text: string) => void;
  onClose: () => void;
  readonly send: (text: string) => boolean;
  readonly close: () => void;
}

export type Dial = (url: string) => Promise<Socket>;
`,
  "connect/jitter.ts": `/** Moves a wait by up to a fifth, so clients spread out. */
export function randomJitter(wait: number): number {
  return Math.round(wait * (0.8 + Math.random() * 0.4));
}
`,
  "connect/listener-set.ts": `export function listenerSet() {
  const listeners = new Set<() => void>();

  return {
    notify: (): void => {
      for (const listener of listeners) listener();
    },
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);

      return () => listeners.delete(listener);
    },
  };
}
`,
};

export const PATHS = [
  "README.md",
  "package.json",
  "connect/",
  "connect/backoff.test.ts",
  "connect/backoff.ts",
  "connect/dial.ts",
  "connect/jitter.ts",
  "connect/listener-set.ts",
  "connect/socket.ts",
  "docs/",
  "docs/connection.md",
  "docs/handbook.pdf",
  "docs/reconnect.md",
  "docs/status-page.html",
  "docs/images/",
  "docs/images/reconnect.png",
  "docs/images/wake.webm",
  "sidebar/",
  "sidebar/chat-list.tsx",
  "sidebar/chat-row.tsx",
  "sidebar/sidebar.tsx",
];

const opened = (text) => ({ version: 1, text, disk: "v1" });

/** What the editor opens. */
export const DOCUMENTS = [
  ...Object.entries(FILES).map(([path, text]) => ({ when: { path }, value: opened(text) })),
  ...Object.entries(EDITS).flatMap(([path, edit]) => (edit.new === undefined ? [] : [{ when: { path }, value: opened(edit.new) }])),
];

const RUN = { ...RETRY.runs[0], usage: { input: 18_400, output: 6_200, cache_read: 212_000, cache_write: 31_000, cost: 0.42 } };

/** The chat, with what it spent and how full its context is. */
export const THREAD = { ...RETRY, chat: { ...RETRY.chat, model: { provider: "anthropic", id: "claude-opus-5-6" }, context: 61_000 }, runs: [RUN] };

export const USAGE = { entries: [{ day: "2026-01-01", chat: CHATS[1].id, model: { provider: "anthropic", id: "claude-opus-5-6" }, usage: RUN.usage }], chats: [] };

/** A bench tab. The editor and every file share one place in the panel. */
export const tab = (id, kind, state, refs) => ({
  id,
  kind,
  ...(kind === "editor" || kind === "file" ? { slot: "editor" } : {}),
  ...(state === undefined ? {} : { state }),
  ...(refs === undefined ? {} : { refs }),
});

export const changesTab = (scope = { kind: "uncommitted" }) => tab("changes_1", "changes", { scope });
export const fileTab = (path, preview = false) => tab(`file_${path}`, "file", { path: path.startsWith("/") ? path : `${NYTE}/${path}`, ...(preview ? { preview } : {}) });
export const editorTab = () => tab("editor_1", "editor");

const place = (one) => one.slot ?? one.id;
export const pane = (content) => ({ kind: "pane", id: `pane_${content}`, content });
/** Panes side by side or one over the other, each a share of the space. */
export const split = (direction, ...nodes) => ({
  kind: "split",
  id: `split_${direction}`,
  direction,
  children: nodes.map((node) => ("node" in node ? { size: 1 / nodes.length, ...node } : { node, size: 1 / nodes.length })),
});
export const stack = (contents, active) =>
  contents.length === 1 ? pane(contents[0]) : { kind: "stack", id: `stack_${contents[0]}`, panes: contents.map(pane), active: `pane_${active ?? contents[0]}` };

/** The desk with these tabs in the folder's workbench. */
export const bench = (tabs, layout) => {
  const [main] = desk(chatPane("chat_retry")).desks;
  return { desks: [{ ...main, benches: [{ folder: NYTE, tabs, layout: layout ?? { root: stack([...new Set(tabs.map(place))]) } }] }] };
};

/** Marks a language server as ready, so no banner shows. */
export const READY = { servers: [{ name: "typescript-language-server", root: NYTE, state: "ready" }] };

/** The sample server with the repository, its files, and these tabs in the workbench. */
export const bakedServer = ({ tabs = [], layout, watch = {}, call = {} } = {}) =>
  withServer({
    watch: {
      "git.watch": status(),
      "files.watch": { cursor: "12", root: NYTE, files: PATHS },
      "documents.open": DOCUMENTS,
      "language.diagnostics": { diagnostics: [] },
      "turns.watch": THREAD,
      ...(tabs.length === 0 ? {} : { "desks.watch": bench(tabs, layout) }),
      ...watch,
    },
    call: {
      ...diffs(CHANGES),
      "git.status": status(),
      "git.refs": { head: BRANCH.head, branch: BRANCH.branch, branches: [{ name: "main", commit: "0f4d2b9c6e8a1735" }, { name: BRANCH.branch, commit: BRANCH.head }], remotes: ["origin"], default: "main" },
      "git.log": { commits: COMMITS, more: false },
      "files.list": { files: PATHS },
      "usage.list": USAGE,
      "language.status": READY,
      "chats.list": { chats: [] },
      "chats.read": THREAD,
      ...call,
    },
  });

/** A window with these tabs in the workbench, which opens as soon as it loads. */
export const withBench = ({ tabs = [], layout, watch, call, streams, steps, ...rest } = {}) => ({
  ...base,
  // The browser and Nyte Code are offered when the Mac app has their bridges.
  bridge: { ...base.bridge, nyteBrowser: { guests: [] }, nyteCode: {} },
  server: bakedServer({ tabs, layout, watch, call }),
  ...rest,
  steps: async (page) => {
    if (streams !== undefined) await stream(page, streams);
    if (tabs.length > 0) await openWorkbench(page);
    await steps?.(page);
  },
});

export const openWorkbench = async (page) => {
  await page.getByRole("button", { name: "Open workbench panel" }).first().click();
  await page.waitForTimeout(150);
};

/** An event that arrives some milliseconds after the one before it. */
export const later = (milliseconds, event) => ({ nyteAfter: milliseconds, nyteEvent: event });

/** Streams a plain value can't stand for: several events, an end with a result, or a failure. Set before a panel asks. */
export const stream = (page, streams) =>
  page.evaluate(async (all) => {
    if (window.nyteStreams === undefined) {
      window.nyteStreams = true;
      const generator = Object.getPrototypeOf(Object.getPrototypeOf((async function* () {})()));
      const { next } = generator;
      const queues = new WeakMap();
      generator.next = async function (...args) {
        const held = queues.get(this);
        if (held?.events.length > 0) {
          const { nyteAfter, nyteEvent, ...plain } = held.events.shift();
          if (nyteAfter !== undefined) await new Promise((done) => setTimeout(done, nyteAfter));
          return { done: false, value: nyteEvent ?? plain };
        }
        if (held?.result !== undefined) return { done: true, value: held.result };
        const event = await next.apply(this, args);
        if (event.done || event.value?.nyteEvents === undefined) return event;
        queues.set(this, { events: [...event.value.nyteEvents], result: event.value.result });
        return this.next();
      };
    }
    const refuse = async ({ fails, code }) => {
      const error = new Error(fails);
      if (code === undefined) throw error;
      // The renderer tells a server's refusal by its class, which only its own modules hold.
      for (const { href } of document.querySelectorAll('link[rel="modulepreload"]')) {
        const found = Object.values(await import(href)).find((one) => typeof one === "function" && one.prototype instanceof Error && String(one).includes('"ServerError"'));
        if (found !== undefined) throw Object.assign(Object.create(found.prototype), { message: fails, code });
      }
      throw error;
    };
    for (const [method, { events, result, ...failure }] of Object.entries(all))
      Object.defineProperty(window.nyteScene.watch, method, { configurable: true, get: () => (failure.fails === undefined ? { nyteEvents: events, result } : refuse(failure)) });
  }, streams);

/** Answers for a repository where only these paths changed. `extra` adds files Git reports without a text diff. */
export const repository = (paths, { extra = [], ...rest } = {}) => ({
  watch: { "git.watch": repositoryStatus(paths, extra, rest) },
  call: { ...diffs([...CHANGES.filter((one) => paths.includes(one.path)), ...extra]), "git.status": repositoryStatus(paths, extra, rest) },
});

const repositoryStatus = (paths, extra, rest) =>
  status({
    files: [
      ...status().files.filter((file) => paths.includes(file.path)),
      ...extra.map(({ path, status: kind, id }) => ({ id, path, status: kind, worktree: kind, ...(kind === "conflicted" ? { conflict: "both modified" } : {}) })),
    ],
    ...rest,
  });

/** Serves the bytes of files the editor reads by address. A path with no answer never arrives. */
export const serveFiles = (page, files) =>
  page.route("**/api/files?*", async (route) => {
    const body = files[new URL(route.request().url()).searchParams.get("path")];
    if (body !== undefined) await (body === "refused" ? route.fulfill({ status: 500, body: "" }) : route.fulfill({ body }));
  });

const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type), data]);
  const length = Buffer.alloc(4);
  const check = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  check.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, check]);
};

/** A chart of how long each wait is, as a PNG. */
export const CHART = (() => {
  const [width, height] = [640, 400];
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2], 8);
  const waits = [250, 500, 1000, 2000, 4000, 8000, 16_000, 30_000, 30_000];
  const rows = Array.from({ length: height }, (_, y) => {
    const row = Buffer.alloc(1 + width * 3, 0xf7);
    row[0] = 0;
    for (const [index, wait] of waits.entries()) {
      const top = 360 - Math.round((wait / 30_000) * 320);
      if (y >= top && y < 360) for (let x = 41 + index * 64; x < 41 + index * 64 + 46; x += 1) row.set([0x3b, 0x82, 0xd6], 1 + x * 3);
    }
    if (y === 360) for (let x = 30; x < 610; x += 1) row.set([0x8a, 0x87, 0x82], 1 + x * 3);
    return row;
  });
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))]);
})();

/** Six seconds of a progress bar, as a VP9 WebM. */
export const CLIP = Buffer.from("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", "base64");

/** A two page PDF. `locked` asks for a password, and `torn` has lost its second page. */
export const handbook = ({ locked = false, torn = false } = {}) => {
  const text = (title, ...body) =>
    [`BT /F1 26 Tf 72 700 Td (${title}) Tj ET`, ...body.map((line, index) => `BT /F2 13 Tf 72 ${660 - index * 22} Td (${line}) Tj ET`)].join("\n");
  const pages = [
    text("Connection handbook", "The desktop app keeps one socket open to its server.", "When the socket drops, the app waits before it dials again.", "Each failure doubles the wait, up to 30 seconds."),
    text("After sleep", "Waking the machine resets the wait.", "The first dial after sleep happens at once."),
  ];
  const page = (contents) => `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${contents} 0 R /Resources << /Font << /F1 7 0 R /F2 8 0 R >> >> >>`;
  const stream = (body) => `<< /Length ${body.length} >>\nstream\n${body}\nendstream`;
  const font = (name) => `<< /Type /Font /Subtype /Type1 /BaseFont /${name} >>`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count 2 /Kids [3 0 R ${torn ? 5 : 4} 0 R] >>`,
    page(5),
    page(6),
    stream(pages[0]),
    stream(pages[1]),
    font("Helvetica-Bold"),
    font("Helvetica"),
    `<< /Filter /Standard /V 1 /R 2 /P -4 /O <${"5a".repeat(32)}> /U <${"a5".repeat(32)}> >>`,
  ];
  let file = "%PDF-1.4\n";
  const starts = objects.map((body, index) => {
    const start = file.length;
    file += `${index + 1} 0 obj\n${body}\nendobj\n`;
    return start;
  });
  const table = file.length;
  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${starts.map((start) => `${String(start).padStart(10, "0")} 00000 n \n`).join("")}`;
  file += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R${locked ? ` /Encrypt 9 0 R /ID [<${"11".repeat(16)}> <${"11".repeat(16)}>]` : ""} >>\nstartxref\n${table}\n%%EOF\n`;
  return Buffer.from(file, "latin1");
};
