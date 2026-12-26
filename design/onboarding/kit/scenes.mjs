// What the boards take from the real app: onboarding as it ships, and the window it opens into, in every theme.
import { chat, chatPane, desk, fresh, MANY_MODELS, thread, transcript, turn, WITH_AGENTS, WORKSPACES } from "../../shipped/desktop/kit/samples/chat.mjs";
import { ALL, FOLDERS, SESSIONS } from "./story.mjs";

const settle = (page, ms = 500) => page.waitForTimeout(ms);
const rest = (page) => page.mouse.move(640, 797);
const press = (name) => (page) => page.getByRole("button", { name }).first().click();

const spaces = FOLDERS.map((folder, index) => ({ ...WORKSPACES[0], id: `ws_${String(index)}`, path: folder.path, name: folder.name, chats: folder.chats.length }));
/** Sam's chats once they are in Nyte. */
const rows = ALL.map((one, index) => chat(`in_${String(index)}`, one.title, Math.round(one.days * 1440), { folder: FOLDERS.find((folder) => folder.name === one.folder).path }));
const INSIDE = { "workspaces.watch": { workspaces: spaces }, "models.watch": WITH_AGENTS };

const RETRY = [
  turn("retry", 150, "Reconnects hammer the server after sleep. Add backoff.", "The socket now waits 250 ms, then doubles up to 30 s, with jitter. Waking the machine resets it.\n\n- `connect/backoff.ts` holds the timing.\n- Two tests cover the reset.\n\nOne case is left. If the server says it is shutting down, should the socket keep trying, or wait for you?"),
];
const window = (name, mode, preset, more = {}) => ({
  ...thread({ row: rows[0], chats: rows, turns: RETRY, watch: INSIDE }),
  name,
  dark: mode === "dark",
  storage: { "nyte:appearance:v1": { theme: mode, palette: palette(preset) } },
  steps: rest,
  ...more,
});

const PRESETS = {
  linear: [["#f9f9fa", "#6d78d5", 30], ["#121213", "#5e6ad2", 27]],
  vercel: [["#ffffff", "#0072f5", 30], ["#0a0a0a", "#006efe", 30]],
  nyte: [["#ffffff", "#3884d2", 30], ["#1b1b1b", "#3884d2", 30]],
  claude: [["#faf9f5", "#c6613f", 30], ["#1f1e1d", "#c6613f", 30]],
  vesper: [["#f5f4f2", "#9c5319", 30], ["#101010", "#bd7634", 30]],
};
function palette(preset) {
  const [light, dark] = PRESETS[preset].map(([base, accent, contrast]) => ({ preset, base, accent, contrast }));
  return { light, dark };
}

const WHY = "Why does the socket reconnect in a loop after sleep?";
/** The same question put to both agents, each in its own pane, or the one answer that was kept. */
const ASKED = [
  ["ask_claude", { provider: "claude-code", id: "opus-5.6" }, "`socket.ts` treats a closed socket as a failed one, so waking starts a retry for every window that was open.\n\n- The timer in `connect/socket.ts:88` is never cleared.\n- Three windows make three timers.\n\nClear the timer on `close`, and start one shared retry on wake. I can write that and a test for waking twice."],
  ["ask_codex", { provider: "codex-cli", id: "gpt-5.9" }, "The loop is in `reconnect()`. Sleep closes the socket, and the wake handler calls it before the old attempt has settled.\n\n1. The first attempt fails while the network is still coming up.\n2. Its handler calls `reconnect()` again at once.\n\nAdd a delay that doubles, and ignore a wake while an attempt is under way."],
];
function asked(name, count) {
  const chats = ASKED.slice(0, count).map(([id, model]) => chat(id, WHY, 1, { folder: spaces[0].path, model, thinking: "off" }));
  const feeds = chats.map((row, index) => {
    const feed = transcript(row, [turn(ASKED[index][0], 2, WHY, ASKED[index][2])]);
    return { when: { chat: row.id }, value: { ...feed, chat: { ...feed.chat, model: ASKED[index][1], thinking: "off" }, runs: feed.runs.map((run) => ({ ...run, model: ASKED[index][1], thinking: "off" })) } };
  });
  const one = thread({ row: chats[0], chats, watch: { ...INSIDE, "workspaces.watch": { workspaces: [spaces[0]] }, "desks.watch": desk(...chats.map((row) => chatPane(row.id))), "turns.watch": feeds }, call: { "chats.read": feeds } });
  return { ...one, name, dark: true, steps: rest };
}

/** Onboarding, on a Mac Nyte has never run on. */
const first = (name, { models = WITH_AGENTS, sessions = SESSIONS, ...scene } = {}) => {
  const one = fresh({ watch: { "chats.watch": { chats: [], pinned: [], more: false }, "workspaces.watch": { workspaces: [] }, "models.watch": models }, call: { "imports.scan": { sessions } } });
  return { ...one, name, bridge: { nyteShell: { ...one.bridge.nyteShell, getGeneralSettings: { openIn: "nyte", startWith: "nyte", onboarded: false } } }, ...scene };
};
const NONE = {
  ...MANY_MODELS,
  default: {},
  listings: [],
  providers: WITH_AGENTS.providers.map((one) => ({ ...one, configured: false, accounts: [], models: [], limits: undefined, sign_in: [{ method: "oauth", name: "Subscription", subscription: true }] })),
};

export const SCENES = [
  first("shipped-agents", { models: NONE, sessions: [], steps: settle }),
  first("shipped-chats", { steps: settle }),
  first("shipped-chats-narrowed", { dark: true, steps: async (page) => { await page.getByRole("tab", { name: "14 days" }).click(); await page.locator('[data-folder$="/dotfiles"] [role="checkbox"]').click(); await rest(page); await settle(page); } }),
  ...Object.keys(PRESETS).flatMap((preset) => ["light", "dark"].map((mode) => window(`app-${preset}-${mode}`, mode, preset))),
  window("app-empty", "light", "nyte", (({ server, storage }) => ({ server, storage }))(fresh({ watch: { "chats.watch": { chats: [], pinned: [], more: false }, "workspaces.watch": { workspaces: [] } } }))),
  asked("app-both", 2),
  asked("app-kept", 1),
  ...["nyte", "claude"].map((preset) => {
    const start = fresh({ watch: { ...INSIDE, "chats.watch": { chats: rows, pinned: [], more: false } }, storage: { "nyte:composer:folder:v1": spaces[0].path, "nyte:appearance:v1": { theme: "light", palette: palette(preset) } } });
    return { ...start, name: `app-start-${preset}`, steps: rest };
  }),
  // The app under onboarding is left out: a real window goes in its place on the board.
  first("shipped-look-frame", { steps: async (page) => { await press("Skip")(page); await settle(page, 900); await page.evaluate(() => { document.querySelector("#root [inert]").style.visibility = "hidden"; }); } }),
];
