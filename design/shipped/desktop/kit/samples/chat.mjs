// Sample data for the chat, composer, editing, images and canvas scenes.
import { crc32, deflateSync } from "node:zlib";
import { ago, base as plain, chat, CHATS, chatPane, desk, MODELS, NYTE, SITE, transcript, turn, withServer, WORKSPACES } from "../sample.mjs";

export { ago, chat, CHATS, chatPane, desk, MODELS, NYTE, SITE, transcript, turn, withServer, WORKSPACES };
/** The Mac app, which has Nyte Code to switch to. */
export const base = { ...plain, bridge: { ...plain.bridge, nyteCode: {} } };

/** The chat most scenes show, and the turn its work belongs to. */
export const RETRY_ROW = CHATS[1];
export const PROMPT = "Reconnects hammer the server after sleep. Add backoff.";
export const REPLY =
  "The socket now waits 250 ms, then doubles up to 30 s, with jitter. Waking the machine resets it.\n\n- `connect/backoff.ts` holds the timing.\n- Two tests cover the reset.";

const START = Date.parse(ago(16));
/** A time some seconds into the run every scene shows. */
export const at = (seconds) => new Date(START + seconds * 1000).toISOString();

const ended = { result: "entry_result", outcome: "ok" };

/** A step the turn has taken. */
export const said = (id, seconds, text, rest = {}) => ({ key: `text:${id}`, entry: `entry_${id}`, kind: "text", created_at: at(seconds), text, ...rest });
export const thought = (id, seconds, text, took = 4) => ({ key: `think:${id}`, entry: `entry_${id}`, kind: "thinking", created_at: at(seconds), started_at: at(seconds), ended_at: at(seconds + took), text });
export const call = (id, seconds, name, kind, input, rest = {}) => ({
  key: `call:${id}`,
  entry: `entry_${id}`,
  kind: "tool",
  created_at: at(seconds),
  started_at: at(seconds),
  ended_at: at(seconds + 1.2),
  name,
  tool: { kind, title: name },
  input,
  ...ended,
  result: `result_${id}`,
  ...rest,
});
/** A call still going: it has no result yet. */
export const going = (step) => {
  const { result: _result, outcome: _outcome, ended_at: _ended, ...open } = step;
  return open;
};

export const read = (id, seconds, path, rest) => call(id, seconds, "read", "read", { path }, rest);
export const search = (id, seconds, query, path, rest) => call(id, seconds, "search", "search", path === undefined ? { query } : { query, path }, rest);
export const shell = (id, seconds, command, text, rest = {}) => call(id, seconds, "shell", "shell", { command, ...rest.input }, { text, ...rest, input: { command, ...rest.input } });
export const edit = (id, seconds, path, edits, rest) => call(id, seconds, "edit", "edit", { path }, { edits, ...rest });
export const mcp = (id, seconds, server, title, input, rest) =>
  call(id, seconds, `mcp__${server}__${title.toLowerCase().replaceAll(" ", "_")}`, "other", input, { tool: { kind: "other", title, extension: `mcp__${server}` }, ...rest });

export const BACKOFF = `${NYTE}/packages/sdk/src/connect/backoff.ts`;
export const SOCKET = `${NYTE}/packages/sdk/src/connect/socket.ts`;
export const BACKOFF_TEST = `${NYTE}/packages/sdk/src/connect/backoff.test.ts`;

export const changed = (path, added, removed, status = "modified") => ({ path, status, added, removed, old: status === "added" ? undefined : `old:${path}`, new: `new:${path}` });

/** The work behind the reply: looked around, changed two files, ran the tests. */
export const STEPS = [
  thought("plan", 2, "**Finding the reconnect loop**\n\nThe socket retries at once when it closes. I need the place that schedules it."),
  search("find", 7, "reconnect", "packages/sdk/src/connect", { text: "socket.ts:41: reconnect();\nsocket.ts:88: function reconnect() {\nlive.ts:12: // reconnects with the socket" }),
  read("socket", 9, SOCKET, { text: "import { open } from ..." }),
  edit("backoff", 40, BACKOFF, [changed(BACKOFF, 38, 0, "added")]),
  edit("wire", 58, SOCKET, [changed(SOCKET, 9, 4)]),
  shell("test", 70, "pnpm --dir packages/sdk test backoff", " ✓ src/connect/backoff.test.ts (2 tests) 14ms\n\n Test Files  1 passed (1)\n      Tests  2 passed (2)\n   Duration  412ms"),
];

/**
 * A window on one chat. `turns` default to the reconnect prompt and reply, `steps` is the last turn's work, and
 * `run`, `header` and `change` add to the last run, the chat's header and the feed.
 */
export function thread({
  row = RETRY_ROW,
  turns = [turn("retry", 16, PROMPT, REPLY)],
  steps,
  run = {},
  live,
  inbox = [],
  header = {},
  change = {},
  children = [],
  chats = CHATS,
  records = [],
  watch = {},
  call: calls = {},
  state,
  ...scene
} = {}) {
  const shown = steps === undefined ? turns : turns.map((one, index) => (index === turns.length - 1 ? { ...one, steps } : one));
  const feed = transcript(row, shown, { inbox, ...change });
  feed.chat = { ...feed.chat, ...header };
  feed.runs = feed.runs.map((one, index) => (index === feed.runs.length - 1 ? { ...one, ...run } : one));
  if (live !== undefined) feed.live = { run: feed.runs.at(-1).id, items: live };
  return {
    ...base,
    server: withServer({
      ...(state === undefined ? {} : { state }),
      watch: {
        "turns.watch": feed,
        "chats.watch": { chats: [...chats.map((one) => (one.id === row.id ? row : one)), ...children], pinned: [], more: false },
        "activity.watch": { records },
        "desks.watch": desk(chatPane(row.id)),
        "git.watch": REPOSITORY,
        "files.watch": FILES,
        "canvas.watch": { canvases: [] },
        "catalog.watch": CATALOG,
        "terminals.watch": { cursor: "1", terminals: [] },
        ...watch,
      },
      call: {
        "chats.read": feed,
        "chats.list": { chats: children },
        "chats.mark_read": {},
        "commands.list": { commands: COMMANDS },
        "git.refs": REFS,
        ...calls,
      },
    }),
    ...scene,
  };
}

/** A turn still going, with no reply yet. */
export const RUNNING = { ended_at: undefined, status: "running" };
export const open = (id, minutes, text, rest = {}) => {
  const { answer: _answer, ...asked } = turn(id, minutes, text, "");
  return { ...asked, ...rest };
};

export const REPOSITORY = {
  cursor: "1",
  repository: { root: NYTE, head: "4f1c2ab9d0e7", branch: "main", upstream: { name: "origin/main", ahead: 1, behind: 0 } },
  files: [],
};

const branch = (name, commit) => ({ name, commit });
export const REFS = {
  head: "4f1c2ab9d0e7",
  branch: "main",
  branches: [branch("main", "4f1c2ab"), branch("sidebar-edges", "91be03d"), branch("release-0.4.5", "c07d5e2")],
  remotes: ["origin"],
  default: "main",
};

export const FILES = {
  cursor: "1",
  root: NYTE,
  files: [
    "AGENTS.md",
    "README.md",
    "package.json",
    "apps/desktop/src/renderer/shell/sidebar.tsx",
    "apps/desktop/src/renderer/shell/code-window.tsx",
    "packages/sdk/src/connect/backoff.ts",
    "packages/sdk/src/connect/backoff.test.ts",
    "packages/sdk/src/connect/live.ts",
    "packages/sdk/src/connect/socket.ts",
    "server/cli/main.go",
  ],
};

export const COMMANDS = [
  { name: "compact", description: "Summarize the chat to free up context", takes_text: true, source: "nyte" },
  { name: "goal", description: "Keep working until the goal is met", takes_text: true, source: "nyte" },
  { name: "review", description: "Review the changes on this branch", source: "nyte", options: [
    { value: "branch", label: "branch", description: "Everything since main" },
    { value: "uncommitted", label: "uncommitted", description: "Only what is not committed yet" },
    { value: "commit", label: "commit", description: "The latest commit" },
  ], completes: true, takes_text: true },
];

export const SKILLS = [
  { name: "canvas", description: "Show charts, tables and diagrams inline in the chat", scope: "user", path: "/Users/sam/.nyte/agent/skills/canvas/SKILL.md" },
  { name: "nyte-design", description: "App-specific design rules: surface taxonomy and spacing rhythm, settings and usage components, copy conventions, and visual review steps", scope: "project", path: `${NYTE}/.agents/skills/nyte-design/SKILL.md` },
];

export const CATALOG = { home: "/Users/sam/.nyte/agent", trusted: true, context_files: [], skills: SKILLS };

const levels = ["off", "low", "medium", "high", "xhigh"];
/** Two signed-in providers with modes, limits and a starred model, and one that is not connected. */
export const MANY_MODELS = {
  connected: true,
  disabled: [],
  default: { model: { provider: "anthropic", id: "claude-opus-5-6" }, thinking: "high" },
  listings: [{ model: { provider: "openai", id: "gpt-5-9" }, starred: true }],
  providers: [
    {
      ...MODELS.providers[0],
      kind: "api",
      limits: { plan: "Max", observed_at: 1767268000, windows: [{ id: "week", label: "weekly", used_percent: 62 }, { id: "session", label: "5-hour", used_percent: 18 }] },
      models: [
        { id: "claude-opus-5-6", name: "Opus 5.6", context_window: 1_000_000, images: true, thinking: levels, default_thinking: "medium", modes: ["fast", "ultracode"] },
        { id: "claude-sonnet-5-5", name: "Sonnet 5.5", context_window: 1_000_000, images: true, thinking: levels, default_thinking: "medium" },
        { id: "claude-haiku-5", name: "Haiku 5", context_window: 200_000, images: true, thinking: ["off"], default_thinking: "off" },
      ],
    },
    {
      id: "openai",
      name: "OpenAI",
      kind: "api",
      configured: true,
      sign_in: [],
      accounts: [{ id: "acct_2", label: "sam@example.com", method: "oauth", active: true }],
      models: [
        { id: "gpt-5-9", name: "GPT-5.9", context_window: 400_000, images: true, thinking: levels, default_thinking: "medium", modes: ["fast", "daybreak"] },
        { id: "gpt-5-9-mini", name: "GPT-5.9 mini", context_window: 400_000, images: true, thinking: levels, default_thinking: "low" },
      ],
    },
  ],
};

const loop = (kind) => (id, name, ...models) => ({ id, name, kind, configured: true, sign_in: [], accounts: [], models: models.map((one) => ({ id: one.toLowerCase().replaceAll(" ", "-"), name: one, thinking: ["off"], default_thinking: "off", context_window: 1_000_000 })) });
/** The same models, and the harnesses and agents this Mac has. */
export const WITH_AGENTS = {
  ...MANY_MODELS,
  providers: [
    ...MANY_MODELS.providers,
    loop("harness")("claude-code", "Claude Code", "Opus 5.6", "Sonnet 5.5"),
    loop("harness")("codex-cli", "Codex", "GPT-5.9"),
    loop("acp")("opencode-acp", "OpenCode", "Auto"),
    loop("acp")("droid", "Droid", "Auto"),
  ],
  disabled: ["droid"],
};

/** Makes a call fail with the server's own error, whose code decides what the app says. Run it before the click. */
export const deny = (method, code, message) => (page) =>
  page.evaluate(async ([name, why, words]) => {
    for (const { href: file } of document.querySelectorAll("link[rel=modulepreload]")) {
      if (!/\/client-[^/]+\.js$/u.test(file)) continue;
      const ServerError = Object.values(await import(file)).find((one) => one?.name === "ServerError");
      if (ServerError !== undefined) window.nyteScene.call[name] = { then: (_, fail) => fail(new ServerError(why, words)) };
    }
  }, [method, code, message]);

/** The server is not answering. */
export const AWAY = { state: { kind: "away", reason: "The server stopped answering.", since: START, unstable: false } };

/** A subagent of the reconnect chat. */
export const child = (id, title, minutes, rest = {}) =>
  chat(id, title, minutes, { parent: RETRY_ROW.id, model: { provider: "anthropic", id: "claude-sonnet-5-5" }, created_at: ago(minutes + 3), ...rest });

/** A PNG of flat rectangles, [colour, left, top, width, height] from back to front. */
function png(width, height, shapes) {
  const pixels = Buffer.alloc((width * 3 + 1) * height);
  for (const [colour, left, top, wide, high] of shapes) {
    const rgb = [colour >> 16, (colour >> 8) & 255, colour & 255];
    for (let y = top; y < top + high; y += 1) for (let x = left; x < left + wide; x += 1) pixels.set(rgb, y * (width * 3 + 1) + 1 + x * 3);
  }
  const part = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const whole = Buffer.alloc(body.length + 8);
    whole.writeUInt32BE(data.length, 0);
    body.copy(whole, 4);
    whole.writeUInt32BE(crc32(body), body.length + 4);
    return whole;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), part("IHDR", header), part("IDAT", deflateSync(pixels)), part("IEND", Buffer.alloc(0))]);
}

/** Two pictures a chat might hold: a window with its sidebar on the right, and a bar chart. */
export const WINDOW_PNG = png(1200, 800, [
  [0xe7e5e0, 0, 0, 1200, 800],
  [0xffffff, 60, 50, 1080, 700],
  [0xf4f3f0, 860, 50, 280, 700],
  ...[0, 1, 2, 3, 4, 5].map((row) => [row === 1 ? 0x3b6ea8 : 0xd8d5cd, 890, 110 + row * 52, [180, 210, 150, 190, 130, 170][row], 18]),
  ...[0, 1, 2, 3, 4, 5, 6].map((row) => [0xdedbd4, 120, 130 + row * 44, [560, 620, 480, 600, 520, 640, 300][row], 16]),
  [0xeef3fa, 120, 480, 640, 150],
  [0x3b6ea8, 120, 660, 640, 44],
]);
export const CHART_PNG = png(960, 640, [
  [0xffffff, 0, 0, 960, 640],
  ...[0, 1, 2, 3].map((line) => [0xe9e7e2, 80, 120 + line * 120, 820, 3]),
  ...[380, 300, 420, 180, 120, 90].map((high, bar) => [bar < 3 ? 0xd2603a : 0x3b6ea8, 110 + bar * 134, 560 - high, 84, high]),
  [0x8a867d, 80, 560, 820, 4],
]);

export const image = (name, size = 48_213) => ({ path: name, name, mime: "image/png", size });
export const PICTURES = { "sidebar-right.png": WINDOW_PNG, "reconnects.png": CHART_PNG };

/** Answers the app's requests for attachments: what it reads, and what it uploads. */
export const attachments = (request) => {
  const url = new URL(request.url());
  if (url.pathname !== "/api/attachments") return undefined;
  if (request.method() === "PUT") {
    const name = url.searchParams.get("name");
    return { status: 200, contentType: "application/json", body: JSON.stringify({ path: name, name, mime: "image/png", size: 48_213 }) };
  }
  const body = PICTURES[url.searchParams.get("path")];
  return body === undefined ? { status: 404, body: "" } : { contentType: "image/png", body };
};

/** Makes a stream fail, which sample answers can't do by themselves, and opens the page again. */
export const refuse = (method, message) => async (page) => {
  await page.addInitScript(([name, words]) => {
    const fail = () => {
      throw new Error(words);
    };
    // The scene's answers arrive in a script of their own, before or after this one.
    let held = window.nyteScene;
    const guard = (scene) => (scene === undefined ? scene : (Object.defineProperty(scene.watch, name, { get: fail, configurable: true }), scene));
    Object.defineProperty(window, "nyteScene", { get: () => guard(held), set: (next) => (held = next), configurable: true });
  }, [method, message]);
  await page.reload();
  await page.waitForTimeout(400);
};

export const messages = (page) => page.getByRole("region", { name: "Messages" });
export const composer = (page) => page.getByRole("form", { name: "Message" }).last();
export const field = (page) => page.locator('[contenteditable][aria-label="Message"]').last();
export const button = (name, exact = true) => (page) => page.getByRole("button", { name, exact });
/** Opens a group of steps by its headline. */
export const unfold = (name) => (page) => messages(page).getByRole("button", { name }).first().click();

/** A window on a new chat in the nyte folder. */
export const fresh = ({ watch = {}, call: calls = {}, state, folder = NYTE, storage = {}, ...scene } = {}) => ({
  ...base,
  storage: { "nyte:composer:folder:v1": folder, ...storage },
  server: withServer({
    ...(state === undefined ? {} : { state }),
    watch: { "desks.watch": desk({ kind: "draft", draft: "draft_1" }), "git.watch": REPOSITORY, "files.watch": FILES, "catalog.watch": CATALOG, "models.watch": WITH_AGENTS, ...watch },
    call: { "chats.list": { chats: [] }, "commands.list": { commands: COMMANDS }, "git.refs": REFS, ...calls },
  }),
  ...scene,
});

/** The desk with these tabs in the chat's workbench. */
export const bench = (row, ...tabs) => {
  const [main] = desk(chatPane(row.id)).desks;
  const slots = [...new Set(tabs.map((tab) => tab.slot ?? tab.id))].map((slot) => ({ kind: "pane", id: `pane_${slot}`, content: slot }));
  return { desks: [{ ...main, benches: [{ folder: row.folder, tabs, layout: { root: slots.length === 1 ? slots[0] : { kind: "stack", id: "stack_1", panes: slots, active: slots[0].id } } }] }] };
};
export const openBench = async (page) => {
  await page.getByRole("button", { name: "Open workbench panel" }).first().click();
  await page.waitForTimeout(400);
};

/** Answers the socket a job's output comes over: what it printed, how much came before that, or a refusal. */
export const prints = (page, output, { before = 0, refused = false } = {}) =>
  page.evaluate(([text, offset, no]) => {
    window.WebSocket = class extends EventTarget {
      constructor() {
        super();
        setTimeout(() => this.dispatchEvent(new Event("open")), 0);
      }
      send() {
        if (this.said) return;
        this.said = true;
        const bytes = new TextEncoder().encode(text);
        const snapshot = new Uint8Array(17);
        snapshot[0] = 0x10;
        new DataView(snapshot.buffer).setBigInt64(1, 1n, true);
        new DataView(snapshot.buffer).setBigInt64(9, BigInt(offset), true);
        const data = new Uint8Array(9 + bytes.length);
        data[0] = 0x11;
        new DataView(data.buffer).setBigInt64(1, BigInt(offset), true);
        data.set(bytes, 9);
        for (const frame of no ? [Uint8Array.of(0x82, 3)] : [Uint8Array.of(0x81), snapshot, data]) this.dispatchEvent(Object.assign(new Event("message"), { data: frame.buffer }));
      }
      close() {}
    };
  }, [output, before, refused]);
