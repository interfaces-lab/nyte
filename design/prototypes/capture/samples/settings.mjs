// Sample data and helpers for the settings, Customize, model picker and update scenes.
import { ago, base, bridge, NYTE, SITE, withServer } from "../sample.mjs";

const HOUR = 3_600_000;
const NOW = Date.parse("2026-01-01T12:00:00Z");
const later = (hours) => NOW + hours * HOUR;
export const HOME = "/Users/sam";

// Settings the server declares, worded as server/app/app.go and packages/agent/src/extensions/web/schema.ts word them.

const SEARCH = [
  ["exa", "Exa"],
  ["tavily", "Tavily"],
  ["firecrawl", "Firecrawl"],
  ["parallel", "Parallel"],
];
const choice = (value, title) => ({ value, title });

export const declared = (id, title, type, page, section, rest = {}) => ({ id, title, type, page, section, source: "nyte", ...rest });

export const NOTIFICATIONS = [
  declared("notifications.when", "Notify me when a chat", "multiple", "notifications", "Notifications", {
    choices: [choice("waiting", "Needs you"), choice("failed", "Fails"), choice("done", "Finishes")],
    default: ["waiting", "failed"],
  }),
  declared("notifications.subagents", "Include subagent chats", "switch", "notifications", "Notifications", { default: false }),
  declared("notifications.dock", "Badge and bounce the Dock icon", "switch", "notifications", "Notifications", { default: true }),
];

export const webSearch = (provider, saved = []) => [
  declared("web.search.provider", "Web search provider", "choice", "models", "Web Search", {
    choices: SEARCH.map(([id, name]) => choice(id, name)),
    default: "parallel",
    value: provider,
  }),
  ...SEARCH.map(([id, name]) =>
    declared(`web.search.key.${id}`, `${name} API key`, "secret", "models", "Web Search", {
      description: `Used while ${name} is the web search provider.`,
      set: saved.includes(id),
    }),
  ),
];

export const SETTINGS = [
  declared("chats.settle_after", "Settle stopped chats after", "choice", "general", "Chats", {
    description: "Failed chats and chats you stopped move to Settled once nothing new happens in them for this long.",
    choices: [choice("1", "1 day"), choice("3", "3 days"), choice("7", "7 days"), choice("14", "14 days"), choice("never", "Never")],
    default: "7",
  }),
  declared("agents.sleep", "Keep the Mac awake", "choice", "server", "Agents", {
    choices: [choice("keep_awake", "While agents work"), choice("power_adapter", "Always on power adapter"), choice("pause", "Never")],
    default: "keep_awake",
  }),
  declared("agents.inline_ui", "Inline UI in replies", "switch", "server", "Agents", {
    description:
      "Agents may write small interactive views, such as a few numbers side by side, a short table or a control, straight into a reply as a ui code block, which the reply draws in place. Clients that can't draw one show its source.",
    default: false,
  }),
  declared("storage.snapshot_days", "Keep run snapshots for (days)", "integer", "server", "Storage", { default: 30, min: 1, max: 3650 }),
  ...NOTIFICATIONS,
  ...webSearch("exa", ["exa"]),
];

/** What extensions can declare: one row of each kind. */
export const EXTENSIONS = [
  { id: "linear.sync", title: "Link chats to issues", description: "Adds the issue a chat names to its title.", type: "switch", section: "Linear", source: "linear", default: true },
  {
    id: "linear.team",
    title: "Default team",
    description: "New issues go here.",
    type: "choice",
    section: "Linear",
    source: "linear",
    choices: [choice("nyt", "Nyte"), choice("web", "Website")],
    value: "nyt",
  },
  {
    id: "linear.events",
    title: "Post updates when a run",
    type: "multiple",
    section: "Linear",
    source: "linear",
    choices: [choice("starts", "Starts"), choice("finishes", "Finishes"), choice("fails", "Fails")],
    value: ["finishes", "fails"],
  },
  { id: "linear.key", title: "Linear API key", description: "Used by the issue tools.", type: "secret", section: "Linear", source: "linear", set: true },
  { id: "release.branch", title: "Release branch", description: "Tags are cut from this branch.", type: "text", section: "Release Notes", source: "release-notes", value: "main" },
  { id: "release.limit", title: "Commits to read", description: "From 1 to 500.", type: "integer", section: "Release Notes", source: "release-notes", value: 200, min: 1, max: 500 },
];

// Models and providers.

const cost = (input, output) => ({ input, output, cache_read: input / 10, cache_write: input * 1.25 });
const model = (id, name, thinking, rest = {}) => ({
  id,
  name,
  context_window: 200_000,
  max_tokens: 32_000,
  images: true,
  ...(thinking === undefined ? {} : { thinking, default_thinking: "medium" }),
  ...rest,
});
const LEVELS = ["off", "low", "medium", "high", "max"];
const KEY = { method: "api_key", name: "API key" };

export const CLAUDE_MODELS = [
  model("claude-opus-5-6", "Opus 5.6", LEVELS, { default_thinking: "high", modes: ["fast"], cost: cost(5, 25) }),
  model("claude-sonnet-5-5", "Sonnet 5.5", LEVELS, { cost: cost(3, 15) }),
  model("claude-haiku-5", "Haiku 5", undefined, { cost: cost(1, 5) }),
];
const GPT_MODELS = [
  model("gpt-5.6-sol", "GPT-5.6 Sol", ["low", "medium", "high", "xhigh"], { context_window: 400_000, modes: ["fast", "daybreak", "ultracode"], cost: cost(2, 12) }),
  model("gpt-5.6-mini", "GPT-5.6 Mini", ["low", "medium", "high"], { context_window: 400_000, cost: cost(0.4, 2) }),
];

export const ANTHROPIC = {
  id: "anthropic",
  name: "Anthropic",
  kind: "api",
  configured: true,
  sign_in: [{ method: "oauth", name: "Claude Pro or Max", subscription: true }, KEY],
  accounts: [{ id: "acct_1", label: "sam@example.com", method: "oauth", active: true }],
  limits: {
    plan: "Max",
    observed_at: NOW,
    windows: [
      { id: "session", label: "Session", used_percent: 42, resets_at: later(2.08), window_minutes: 300 },
      { id: "week", label: "Weekly", used_percent: 74, resets_at: later(77), window_minutes: 10_080 },
    ],
  },
  models: CLAUDE_MODELS,
};
export const CODEX = {
  id: "openai-codex",
  name: "OpenAI Codex",
  kind: "api",
  configured: true,
  sign_in: [
    { method: "oauth", name: "ChatGPT Plus or Pro", subscription: true },
    { method: "device", name: "a device code", subscription: true },
  ],
  accounts: [
    { id: "acct_2", label: "sam@example.com", method: "oauth", active: true },
    { id: "acct_3", label: "studio@example.com", method: "oauth" },
  ],
  limits: {
    plan: "Pro",
    observed_at: NOW,
    windows: [
      { id: "session", label: "Session", used_percent: 18, resets_at: later(4.2), window_minutes: 300 },
      { id: "week", label: "Weekly", used_percent: 93, resets_at: later(30), window_minutes: 10_080 },
    ],
  },
  models: GPT_MODELS,
};
const off = (id, name, sign_in, rest = {}) => ({ id, name, kind: "api", configured: false, sign_in, accounts: [], models: [], ...rest });
export const ADDABLE = [
  off("opencode-go", "OpenCode Go", [KEY]),
  off("opencode", "OpenCode", [KEY]),
  off("github-copilot", "GitHub Copilot", [{ method: "oauth", name: "GitHub account", subscription: true }]),
  off("google", "Google", [KEY]),
  off("openai", "OpenAI", [KEY]),
  off("openrouter", "OpenRouter", [{ method: "oauth", name: "OpenRouter account" }, KEY]),
  off("mistral", "Mistral", [KEY]),
  off("vercel-ai-gateway", "Vercel AI Gateway", [KEY]),
  off("xai", "xAI", [KEY]),
];
export const LOCAL = { id: "studio", name: "Studio", kind: "api", configured: true, sign_in: [], accounts: [], models: [model("qwen3-coder", "Qwen3 Coder", undefined)] };
export const CLAUDE_CODE = {
  id: "claude-code",
  name: "Claude Code",
  kind: "harness",
  configured: true,
  sign_in: [],
  accounts: [],
  models: [
    { id: "opus", name: "Opus" },
    { id: "sonnet", name: "Sonnet" },
  ],
};
export const CODEX_CLI = { id: "codex-cli", name: "Codex", kind: "harness", configured: true, sign_in: [], accounts: [], models: [] };
export const ANTIGRAVITY = { id: "antigravity", name: "Antigravity", kind: "acp", configured: false, sign_in: [{ method: "oauth", name: "Google account" }], accounts: [], models: [] };
export const DROID = { id: "droid", name: "Droid", kind: "acp", configured: false, sign_in: [], accounts: [], models: [] };

const listing = (provider, id, rest) => ({ model: { provider, id }, ...rest });
export const VIEW = {
  connected: true,
  disabled: [],
  default: { model: { provider: "anthropic", id: "claude-opus-5-6" }, thinking: "high" },
  listings: [listing("anthropic", "claude-opus-5-6", { starred: true }), listing("anthropic", "claude-haiku-5", { hidden: true })],
  providers: [ANTHROPIC, CODEX, ...ADDABLE, CLAUDE_CODE, ANTIGRAVITY],
};

// The Nyte Server page.

export const SERVER = { id: "server", name: "Studio", version: "0.4.4", build: "8f3c1d20", schema: "s", home: "/Users/sam/.nyte", started_at: ago(3 * 1440 + 4 * 60) };
export const TAILNET = {
  enabled: true,
  state: "running",
  hostname: "studio",
  dns_name: "studio.tail1a2b.ts.net",
  address: "https://studio.tail1a2b.ts.net",
  login_name: "sam@example.com",
  https: "available",
};
export const DEVICES = [
  { key: "phone", name: "Sam’s iPhone", login: "sam@example.com", paired_at: "2025-11-14T17:00:00Z", connected: 1 },
  { key: "air", name: "Sam’s MacBook Air", login: "sam@example.com", paired_at: "2025-12-02T17:00:00Z", connected: 0 },
];

/** A QR code's look: its three corners and a fixed scatter. It holds no link. */
function qr(size = 33) {
  let seed = 7;
  const scatter = () => {
    seed = (seed * 16_807) % 2_147_483_647;
    return seed % 100 < 48 ? "1" : "0";
  };
  const corner = (x, y) => {
    const ring = Math.max(Math.abs(x - 3), Math.abs(y - 3));
    return ring > 4 ? undefined : ring === 4 || ring === 2 ? "0" : "1";
  };
  return Array.from({ length: size }, (_, y) =>
    Array.from({ length: size }, (_, x) => corner(x, y) ?? corner(x - size + 7, y) ?? corner(x, y - size + 7) ?? scatter()).join(""),
  );
}
export const PAIRING = { link: "nyte://pair?at=studio.tail1a2b.ts.net", qr: qr(), until: "2026-01-01T12:05:00Z" };
export const REQUEST = { device: "ipad", name: "Sam’s iPad", login: "sam@example.com", code: "418205" };

// Usage.

/** Sixty days of steady use, so the month on screen has one before it to compare with. */
export function usage({ priced = true, days = 60, models = USED, chats = USED_CHATS } = {}) {
  const entries = [];
  for (let back = days - 1; back >= 0; back -= 1) {
    const day = new Date(NOW - back * 24 * HOUR).toISOString().slice(0, 10);
    const weekend = [0, 6].includes(new Date(NOW - back * 24 * HOUR).getUTCDay());
    models.forEach(([provider, id, weight, rate, cached], at) => {
      const size = weight * (weekend ? 0.25 : 1) * (1 + 0.5 * Math.sin(back * 1.7 + at * 2)) * (back < 30 ? 1.18 : 1);
      if (size < 0.05) return;
      const prompt = Math.round(size * 4_000_000);
      const cache_read = Math.round(prompt * cached);
      entries.push({
        day,
        chat: chats[(back + at * 3) % chats.length].id,
        model: { provider, id },
        usage: {
          input: prompt - cache_read,
          cache_read,
          cache_write: Math.round(prompt * 0.04),
          output: Math.round(size * 90_000),
          ...(priced ? { cost: Number((size * rate).toFixed(3)) } : {}),
        },
      });
    });
  }
  return { entries, chats, first: entries[0]?.day };
}
const USED = [
  ["anthropic", "claude-opus-5-6", 1, 5.2, 0.91],
  ["openai-codex", "gpt-5.6-sol", 0.7, 3.1, 0.84],
  ["anthropic", "claude-sonnet-5-5", 0.45, 2.2, 0.88],
  ["openai-codex", "gpt-5.6-mini", 0.3, 0.5, 0.79],
  ["openrouter", "kimi-k3", 0.18, 0.6, 0.31],
];
const USED_CHATS = [
  ["layout", "Move the sidebar to any edge", NYTE],
  ["retry", "Fix reconnect backoff", NYTE],
  ["release", "Review the release flow", NYTE],
  ["cold", "Benchmark cold start", NYTE],
  ["order", "Order form validation", SITE],
  ["tokens", "Port sidebar tokens", NYTE],
  ["photos", "Compress the bread photos", SITE],
  ["notes", "Plan the week", undefined],
].map(([id, title, folder]) => ({ id: `chat_${id}`, title, ...(folder === undefined ? {} : { folder }) }));

// Customize.

const tools = (count) => Array.from({ length: count }, (_, index) => `tool_${String(index)}`);
export const LINEAR = { name: "linear", url: "https://mcp.linear.app/mcp", state: "connected", tools: tools(27) };
export const SENTRY = { name: "sentry", command: "npx", args: ["-y", "@sentry/mcp-server"], env: { SENTRY_ORG: "bakery" }, state: "connected", tools: tools(12) };
export const NOTION = { name: "notion", url: "https://mcp.notion.com/mcp", state: "needs_sign_in", tools: [] };
export const POSTGRES = { name: "postgres", command: "postgres-mcp", args: ["--dsn", "postgresql://localhost/nyte"], state: "failed", error: "spawn postgres-mcp ENOENT", tools: [] };
export const FIGMA = { name: "figma", url: "http://127.0.0.1:3845/mcp", headers: { Authorization: "Bearer figd_sample" }, state: "failed", error: "connection refused", tools: [] };
export const PLAYWRIGHT = { name: "playwright", command: "npx", args: ["@playwright/mcp"], state: "starting", tools: [] };
export const GITHUB = { name: "github", url: "https://api.githubcopilot.com/mcp/", disabled: true, state: "off", tools: [] };
export const MCP = [LINEAR, SENTRY, NOTION, POSTGRES, FIGMA, PLAYWRIGHT, GITHUB];

const skill = (name, description, scope, root) => ({ name, description, scope, path: `${root}/${name}/SKILL.md` });
export const CATALOG = {
  home: HOME,
  trusted: true,
  context_files: [],
  commands: [],
  skills: [
    skill("cli-design", "Contract for the nyte command: streams, options, help and errors", "project", `${NYTE}/.agents/skills`),
    skill("nyte-styles", "StyleX tokens, cascade layers and materials", "project", `${NYTE}/.agents/skills`),
    skill("release-notes", "Write release notes from the commits since the last tag", "user", `${HOME}/.agents/skills`),
    skill("unslop", "Cut AI tells from any writing", "user", `${HOME}/.agents/skills`),
    skill("canvas", "Show a chart, table or diagram in the chat", "extension", `${HOME}/.nyte/extensions/canvas/skills`),
  ],
};

// Scenes.

const withShell = (shell) => ({ nyteShell: { ...bridge.nyteShell, ...shell } });

/** The Mac bridge as the shipped app fills it. */
export const mac = { nyteCode: {}, ...withShell({
  getGeneralSettings: { openIn: "nyte", startWith: "nyte", installUpdates: false, dockIcon: "system" },
  getUpdates: { version: "0.4.4", channel: "stable", state: { kind: "current" }, checkedAt: ago(35) },
  getServerUpdate: { kind: "current" },
  findServer: { running: { version: "0.4.4", build: "8f3c1d20" } },
  listFonts: { sans: ["Avenir Next", "Helvetica Neue", "Lucida Grande", "Optima", "Verdana"], monospace: ["Andale Mono", "Courier New", "Menlo", "Monaco"] },
}) };
/** The Mac app, with some of what it reports changed. */
export const macWith = (shell) => ({ ...mac, nyteShell: { ...mac.nyteShell, ...shell } });
/** A browser, which has no Mac app. */
export const web = { nyteShell: { ...mac.nyteShell, platform: "web" } };

/** The sample server with what the settings pages ask for. */
export const settingsServer = ({ watch = {}, call = {}, ...rest } = {}) =>
  withServer({
    ...rest,
    watch: {
      "settings.watch": { settings: SETTINGS, sections: [] },
      "models.watch": VIEW,
      "server.watch": SERVER,
      "server.tailscale.watch": TAILNET,
      "server.pairing.watch": { devices: DEVICES },
      "mcp.watch": { servers: MCP },
      "catalog.watch": CATALOG,
      ...watch,
    },
    call: {
      "secrets.list": { secrets: SECRETS },
      "usage.list": usage(),
      "server.pairing.open": PAIRING,
      "server.pairing.close": {},
      "server.version": SERVER,
      ...call,
    },
  });

const secret = (name, minutes, expires_at) => ({ name, path: `${HOME}/.nyte/secrets/${name}`, updated_at: ago(minutes), ...(expires_at === undefined ? {} : { expires_at }) });
export const SECRETS = [
  secret("CLOUDFLARE_TOKEN", 60, "2026-01-01T12:40:00Z"),
  secret("NPM_TOKEN", 600, "2026-01-02T06:00:00Z"),
  secret("SENTRY_TOKEN", 3 * 1440, "2026-01-28T12:00:00Z"),
  secret("STRIPE_KEY", 20 * 1440),
];

/** One page of the settings window, at the size main/settings-window.ts first opens it. */
export const settingsPage = (page) => (name, rest = {}) => ({
  ...base,
  server: settingsServer(),
  bridge: mac,
  name,
  page: `settings.html?page=${page}`,
  width: 1000,
  height: 720,
  ...rest,
});

/** What the open chat has cost, which the main window shows beside it. */
const SPENT = {
  entries: [{ day: "2026-01-01", chat: "chat_retry", model: { provider: "anthropic", id: "claude-opus-5-6" }, usage: { input: 8200, output: 3100, cache_read: 52_000, cost: 0.42 } }],
  chats: [{ id: "chat_retry", title: "Fix reconnect backoff", folder: NYTE }],
  first: "2026-01-01",
};

/** The main window. */
export const main = (name, rest = {}) => {
  const scene = { ...base, server: settingsServer(), bridge: mac, name, ...rest };
  return { ...scene, server: { ...scene.server, call: { ...scene.server.call, "usage.list": SPENT } } };
};

export const button = (name, exact = true) => (page) => page.getByRole("button", { name, exact });
export const menuitem = (name) => (page) => page.getByRole("menuitem", { name, exact: true });
/** A button in a dialog. */
export const dialogButton = (name) => (page) => page.getByRole("dialog").getByRole("button", { name, exact: true });
/** A button in a confirm dialog. */
export const confirm = (name) => (page) => page.getByRole("alertdialog").getByRole("button", { name, exact: true });
/** A row of a settings page, by its title. */
export const row = (page, title) => page.locator("[data-settings-row]").filter({ has: page.getByText(title, { exact: true }) });

// The sample server sends each stream one answer. These run in the page to reach states that need more.

const patchStreams = () => {
  const prototype = Object.getPrototypeOf(Object.getPrototypeOf((async function* () {})()));
  const { next } = prototype;
  const waiting = new WeakMap();
  prototype.next = function (...given) {
    const queue = waiting.get(this) ?? [];
    if (queue.length > 0) return Promise.resolve(queue.shift()).then((value) => ({ done: false, value }));
    return next.apply(this, given).then((result) => {
      if (result.value?.sceneError !== undefined) throw new Error(result.value.sceneError);
      if (result.value?.sceneLater !== undefined) {
        const [now, next] = result.value.sceneLater;
        waiting.set(this, [new Promise((resolve) => (window.sceneNext = () => resolve(next)))]);
        return { done: false, value: now };
      }
      if (result.value?.sceneSteps === undefined) return result;
      const [first, ...rest] = result.value.sceneSteps;
      waiting.set(this, rest);
      return { done: false, value: first };
    });
  };
};
const patchShell = () => {
  const shell = window.nyteShell;
  const heard = {};
  window.nyteShell = new Proxy(shell, {
    get: (target, key) =>
      typeof key === "string" && /^on[A-Z]/u.test(key)
        ? (listener) => {
            (heard[key] ??= new Set()).add(listener);
            return () => heard[key].delete(listener);
          }
        : target[key],
  });
  window.sceneSay = (key, value) => heard[key]?.forEach((listener) => listener(value));
};

/** A stream's answer that sends each of these in turn. */
export const inTurn = (...sceneSteps) => ({ sceneSteps });
/** A stream's answer now, and the next one, sent by sendNext(page). One stream in a scene can use it. */
export const thenLater = (...sceneLater) => ({ sceneLater });
export const sendNext = (page) => page.evaluate(() => window.sceneNext());
/** A stream's answer that ends it with this message. */
export const broken = (sceneError) => ({ sceneError });

/** The parts of a scene that uses inTurn, broken, thenLater or say: its steps, and streams whose answers it changes. */
export const prepared = (steps, watch = {}) => ({
  before: async (page) => {
    await page.addInitScript(patchStreams);
    await page.addInitScript(patchShell);
    await page.addInitScript((changed) => Object.assign(window.nyteScene.watch, changed), watch);
  },
  ...(steps === undefined ? {} : { steps }),
});

/** What the Mac tells the page, such as say(page, "onUpdatesChange", updates). */
export const say = (page, listener, value) => page.evaluate(([key, sent]) => window.sceneSay(key, sent), [listener, value]);

/** Changes what the server answers from here on. */
export const answer = (page, kind, method, value) => page.evaluate(([where, name, next]) => (window.nyteScene[where][name] = next), [kind, method, value]);

/** A message box as macOS draws it: icon, bold message, detail, then buttons with the default first. */
export const messageBox = ({ message, detail, buttons, defaultId, warning }) => {
  const button = (label, index) =>
    `<div data-button="${label}" style="width:113px;height:28px;border-radius:14px;box-sizing:border-box;display:flex;align-items:center;justify-content:center;font-size:13px;font-weight:500;${
      index === defaultId ? "background:#0a7aff;color:#fff" : "background:color-mix(in srgb, var(--nyte-content-primary) 10%, transparent);color:var(--nyte-content-primary)"
    }">${label}</div>`;
  const icon = warning
    ? `<svg width="56" height="56" viewBox="0 0 56 56"><path d="M28 6 L52 48 H4 Z" fill="#ffcc00" stroke="#e0a800" stroke-width="2" stroke-linejoin="round"/><path d="M28 20 V34" stroke="#2b2b2b" stroke-width="4" stroke-linecap="round"/><circle cx="28" cy="41" r="2.5" fill="#2b2b2b"/></svg>`
    : `<svg width="56" height="56" viewBox="0 0 56 56"><rect x="4" y="4" width="48" height="48" rx="12" fill="#c5d3f5"/><circle cx="21" cy="21" r="8" fill="#2f4a9e"/><circle cx="35" cy="21" r="8" fill="#4a68c4"/><circle cx="21" cy="35" r="8" fill="#4a68c4"/><circle cx="35" cy="35" r="8" fill="#2f4a9e"/></svg>`;
  return `<div style="width:100%;height:100vh;display:flex;align-items:center;justify-content:center;font-family:-apple-system,system-ui,sans-serif">
  <div style="width:268px;padding:18px 16px 16px;border-radius:24px;background:var(--nyte-bg-elevated);border:1px solid color-mix(in srgb, var(--nyte-content-primary) 14%, transparent);box-shadow:0 18px 48px rgba(0,0,0,0.28);color:var(--nyte-content-primary);display:flex;flex-direction:column;gap:10px;box-sizing:border-box">
    ${icon}
    <div style="font-size:13px;line-height:17px;font-weight:700">${message}</div>
    <div style="font-size:11px;line-height:14px">${detail}</div>
    <div style="display:flex;gap:8px;margin-top:6px">${buttons.toReversed().map((label) => button(label, buttons.indexOf(label))).join("")}</div>
  </div>
</div>`;
};
export const boxButton = (label) => `[data-button="${label}"]`;

/** More models than the panel lists without a filter. */
export const MANY_MODELS = {
  id: "openrouter",
  name: "OpenRouter",
  kind: "api",
  configured: true,
  sign_in: [KEY],
  accounts: [{ id: "acct_4", label: "API key", method: "api_key", active: true }],
  models: ["Kimi K3", "GLM 5.2", "DeepSeek V4", "Qwen3 Max", "MiniMax M3", "Devstral 3", "Grok 5", "Gemini 3 Pro", "Gemini 3 Flash", "Sonnet 5.5", "Opus 5.6", "GPT-5.6 Sol", "GPT-5.6 Mini", "Llama 5"].map((name, index) =>
    model(name.toLowerCase().replaceAll(" ", "-"), name, undefined, { context_window: [262_144, 200_000, 131_072][index % 3] }),
  ),
};

export const IMPORTED = {
  name: "Flour",
  scheme: "light",
  colors: { "editor.background": "#fbf7f0", "editor.foreground": "#3b332b" },
  tokenColors: [{ scope: ["keyword"], settings: { foreground: "#a4492f" } }],
};

export const SKILL_FILE = {
  version: 1,
  disk: "present",
  text: "---\nname: nyte-styles\ndescription: StyleX tokens, cascade layers and materials\n---\n\n# Styles\n\nRead the tokens before writing a style.\n\n- Take colors from `role`.\n- Take spacing from `space`.\n- Never write a raw hex value.\n",
};
