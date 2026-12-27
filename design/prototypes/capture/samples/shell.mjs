// Sample data and helpers for the desktop shell's scenes.
import { ago, base, bridge, chat, chatPane, CHATS, MODELS, NYTE, RETRY, server, SITE, transcript, turn, WORKSPACES } from "../sample.mjs";

export const NOTES = "/Users/sam/Developer/field-notes";

export const HEAD = "28a7e50312c4f1b7a0d6e95b3c8f24d17a60be39";

/** The sample server with what a chat window also asks for, so no part of the frame waits. */
export const shellServer = {
  watch: {
    ...server.watch,
    "canvas.watch": { canvases: [], drafts: [], islands: [] },
    "files.watch": { cursor: "1", root: NYTE, files: ["AGENTS.md", "package.json", "packages/sdk/src/connect/backoff.ts", "packages/sdk/src/connect/backoff.test.ts"] },
    "git.watch": { cursor: "1", repository: { root: NYTE, head: HEAD, branch: "main" }, files: [] },
    "catalog.watch": { trusted: true, context_files: [], skills: [] },
  },
  call: {
    ...server.call,
    "chats.list": { chats: [] },
    "chats.mark_read": {},
    "usage.list": { entries: [], chats: [] },
    "files.stat": { exists: false },
  },
};

export const shellWith = ({ watch = {}, call = {}, ...rest }) => ({
  ...rest,
  watch: { ...shellServer.watch, ...watch },
  call: { ...shellServer.call, ...call },
});

/**
 * Runs before the app loads. Keeps what the app listens to on the Mac bridge, so `tell` can send it, and the streams
 * it watches, so `say` can add to them. A stream or bridge value of `{ $fails: "…" }` is that error.
 */
const listen = (page) =>
  page.addInitScript(() => {
    const heard = new Map();
    const shell = window.nyteShell;
    window.nyteTell = (event, ...values) => heard.get(event)?.forEach((listener) => listener(...values));
    window.nyteShell = new Proxy(
      {},
      {
        has: () => true,
        get: (_, key) => {
          if (typeof key !== "string" || !/^on[A-Z]/u.test(key))
            return typeof shell[key] === "function"
              ? async () => {
                  const value = await shell[key]();
                  if (value?.$fails !== undefined) throw new Error(value.$fails);
                  return value;
                }
              : shell[key];
          return (listener) => {
            heard.set(key, [...(heard.get(key) ?? []), listener]);
            return () => heard.set(key, heard.get(key).filter((one) => one !== listener));
          };
        },
      },
    );

    // Every watch in the sample server is one async generator, so its prototype sees each value on the way out.
    const streams = Object.getPrototypeOf(Object.getPrototypeOf((async function* () {})()));
    const { next } = streams;
    const open = new Map();
    const methodOf = (value) =>
      Object.entries(window.nyteScene.watch).find(([, answer]) => answer === value || (Array.isArray(answer) && answer.some((one) => one.value === value)))?.[0];
    streams.next = function (...args) {
      return Promise.race([
        next.apply(this, args).then((result) => {
          if (result.value?.$fails !== undefined) throw new Error(result.value.$fails);
          open.set(this, { ...open.get(this), method: methodOf(result.value) });
          return result;
        }),
        new Promise((resolve) => open.set(this, { ...open.get(this), send: resolve })),
      ]);
    };
    window.nyteSay = (method, value) => {
      for (const stream of open.values()) if (stream.method === method) stream.send({ value, done: false });
    };
  });

/** Sends an event the Mac sends, such as a menu command. */
export const tell = (page, event, ...values) => page.evaluate(([name, list]) => window.nyteTell(name, ...list), [event, values]);

/** Adds a value to a stream the app already watches. */
export const say = async (page, method, value) => {
  await page.evaluate(([name, next]) => window.nyteSay(name, next), [method, value]);
  await page.waitForTimeout(300);
};

/** Every shell scene starts here: a whole window, with the Nyte and Nyte Code switch the packaged app has. */
export const win = { ...base, server: shellServer, bridge: { ...bridge, nyteCode: {} }, before: listen };

const VIEW = { grouping: "repository", sort: "created", show: ["updated"], statuses: [], environments: [], archived: false };
/** The sidebar's saved view, with some choices changed. */
export const sidebarView = (changes) => ({ "nyte.desktop.sidebar.view.v2": { ...VIEW, ...changes } });
export const BY_STATUS = { "nyte.desktop.sidebar.by-status.v1": true };

export const FOLDERS = [...WORKSPACES, { ...WORKSPACES[1], id: "ws_notes", path: NOTES, name: "field-notes", git: false, chats: 1 }];

export const ASK = { id: "act_release", app: "Nyte", state: "blocked", kind: "question", title: "Publish 0.4.4 to the stable channel?", chat: "chat_release", run: "run_release" };

/** One row for each mark a chat can have. */
export const MARKED = [
  chat("layout", "Move the sidebar to any edge", 2, { status: "running", started_at: ago(4) }),
  chat("retry", "Fix reconnect backoff", 14, { unread: true }),
  chat("release", "Review the release flow", 26, { status: "running", waiting: 1 }),
  chat("schema", "Regenerate the API schema", 6, { status: "running", retrying: true }),
  chat("watcher", "Watch the canary build", 9),
  chat("usage", "Chart usage by day", 52, { status: "failed", failure: "rate_limit", error: "429 rate limited" }),
  chat("icons", "Swap the tray icons", 75, { status: "stopped" }),
  chat("outbox", "Audit the outbox", 95),
  chat("outbox_child", "Read the retry paths", 95, { parent: "chat_outbox", status: "running" }),
  chat("cold", "Benchmark cold start", 180),
  chat("blank", "", 240),
];

export const MARKED_RECORDS = [ASK, { ...ASK, id: "act_child", title: "Read files outside the folder?", chat: "chat_outbox_child", run: "run_child" }, { id: "job_canary", app: "job", state: "working", title: "pnpm canary --watch", chat: "chat_watcher", run: "run_watcher" }];

/** Enough finished chats to page through. */
export const OLDER = [
  "Rename the settings pages", "Trim the launch path", "Read the tray menu aloud", "Cache model listings", "Sort files by change",
  "Drop the old updater", "Show usage by model", "Fix the split shortcut", "Test the desk store", "Move icons to Central",
  "Count tokens per chat", "Explain the outbox", "Check contrast in dark", "Tidy the release notes", "Watch the lock file",
  "Pair the iPhone app", "Name the build artifacts", "Measure typing delay", "Split the API types", "Quiet the test output",
].map((title, index) => chat(`old_${String(index)}`, title, 1500 + index * 700));

export const harness = (id, name, kind, models) => ({
  id,
  name,
  kind,
  configured: true,
  sign_in: [],
  accounts: [],
  models: models.map((model) => ({ id: `${id}-${model.toLowerCase().replaceAll(/[^a-z0-9]+/gu, "-")}`, name: model, thinking: ["low", "medium", "high"], default_thinking: "medium" })),
});

export const AGENTS = {
  ...MODELS,
  providers: [...MODELS.providers, harness("claude-code", "Claude Code", "harness", ["Opus 5.6"]), harness("codex-cli", "Codex", "harness", ["GPT-5.6"]), harness("opencode-acp", "OpenCode", "acp", ["Auto"])],
};

export const siteChat = (id, title, minutes, rest = {}) => chat(id, title, minutes, { folder: SITE, ...rest });
export const homeChat = (id, title, minutes, rest = {}) => chat(id, title, minutes, { folder: undefined, ...rest });

/** An empty new chat, started three minutes ago. */
export const newChat = (id = "draft_1") => ({ kind: "draft", draft: id, started_at: Date.parse(ago(3)) });

const pane = (content, index) => ({ kind: "pane", id: `pane_${String(index + 1)}`, content });
/** The window's desk as columns of panes, and the pane that fills it when one is zoomed. */
export const grid = (columns, zoom) => {
  let count = 0;
  const column = (contents, at) => {
    const panes = contents.map((content) => pane(content, count++));
    return panes.length === 1
      ? panes[0]
      : { kind: "split", id: `split_${String(at)}`, direction: "column", children: panes.map((node) => ({ node, size: 1 / panes.length })) };
  };
  const nodes = columns.map(column);
  const root = nodes.length === 1 ? nodes[0] : { kind: "split", id: "split_row", direction: "row", children: nodes.map((node) => ({ node, size: 1 / nodes.length })) };
  return { desks: [{ id: "desk_main", label: "Main", revision: 1, benches: [], tabs: [{ id: "tab_1", preview: false, layout: zoom === undefined ? { root } : { root, zoom } }] }] };
};

export const LAYOUT = transcript(
  CHATS[0],
  [
    turn("layout", 4, "Let the sidebar dock to the left or the right.", "", {
      answer: undefined,
      work: { steps: 3, calls: 2 },
      steps: [
        { key: "layout_1", entry: "entry_layout_1", kind: "text", created_at: ago(4), ended_at: ago(3), text: "The width and the resize handle both assume the left edge. I'll move that into one place first." },
      ],
    }),
  ],
  { runs: [{ id: "run_layout", status: "running", created_at: ago(4) }] },
);
export const RELEASE = transcript(CHATS[2], [turn("release", 27, "Check the release flow before 0.4.4 goes out.", "The build signs, notarizes and uploads. Only the stable channel is left to publish.")]);
export const COLD = transcript(CHATS[3], [turn("cold", 182, "How long does a cold start take now?", "**412 ms** to the first frame, down from 640 ms. The splash no longer shows on this Mac.")]);
export const ORDER = transcript(CHATS[5], [turn("order", 42, "Reject orders with a past pickup date.", "The form now checks the pickup date in the shop's time zone, and says which field is wrong.")]);

/** What each chat holds, by the chat asked for. */
export const TALKS = [
  { when: { chat: "chat_layout" }, value: LAYOUT },
  { when: { chat: "chat_release" }, value: RELEASE },
  { when: { chat: "chat_cold" }, value: COLD },
  { when: { chat: "chat_order" }, value: ORDER },
  { when: {}, value: RETRY },
];
shellServer.watch["turns.watch"] = TALKS;
shellServer.call["chats.read"] = TALKS;
/** The window with one chat open. */
export const showing = (id) => grid([[chatPane(id)]]);

const HOST = { id: "server", name: "Studio", version: "0.4.4", build: "1", schema: "s" };
export const hosted = () => ({ kind: "open", server: HOST, fit: "fits" });
/** Loses the host after the window has loaded, so what it already showed stays. The scene's server needs `state: hosted()`. */
export const goAway = async (page, rest = {}) => {
  await page.evaluate((next) => Object.assign(window.nyteScene.state, next), { kind: "away", since: Date.parse(ago(1)), unstable: false, ...rest });
  await tell(page, "onServerUpdateChange", { kind: "current" });
  // The app reads the connection again when it draws, and a new value makes it draw.
  await page.evaluate(() => window.nyteSay("models.watch", { ...window.nyteScene.watch["models.watch"], again: 1 }));
  await page.waitForTimeout(400);
};
