import {
  ago, attachments, AWAY, bench, button, CHATS, child, composer, field, fresh, MANY_MODELS, messages, MODELS, NYTE, open, openBench, PROMPT, RETRY_ROW, RUNNING, SITE, STEPS, thread, turn, WITH_AGENTS, WORKSPACES,
} from "../samples/chat.mjs";

const settle = (page, ms = 400) => page.waitForTimeout(ms);
const inComposer = (name) => (page) => composer(page).getByRole("button", { name, exact: typeof name === "string" });
const type = (text) => async (page) => { await field(page).click(); await page.keyboard.type(text); await settle(page); };
const item = (name) => (page) => page.getByRole("menuitem", { name });
const ONLY_NYTE = { "models.watch": MANY_MODELS };
const NO_MODELS = { "models.watch": { ...MODELS, default: {}, providers: MODELS.providers.map((one) => ({ ...one, kind: "api", configured: false, accounts: [], models: [] })) } };
const ASK = "Add a test for waking twice in a row.";

const start = (scene) => ({ surface: "desktop-chat/New chat composer", ...scene });
const answerer = (scene) => ({ surface: "desktop-chat/Answerer bar", ...scene });
const toggle = (name) => (page) => page.getByRole("group", { name: "Answered By" }).getByRole("button", { name, exact: true });
const harness = (scene) => ({ surface: "desktop-chat/Harnesses and Agents menu", ...scene });
const openHarness = async (page) => { await button("Harnesses and Agents")(page).click(); await settle(page); };
const switchItem = (name) => (page) => page.getByRole("menuitemcheckbox", { name });

const workspace = (scene) => ({ surface: "desktop-chat/Workspace menu", ...scene });
const openWorkspaces = async (page) => { await page.getByRole("button", { name: /^Workspace: / }).click(); await settle(page); };
const folder = (name) => (page) => page.getByRole("menuitemradio", { name });
const more = (id, path) => ({ ...WORKSPACES[0], id: `ws_${id}`, path: `/Users/sam/Developer/${path}`, name: path.split("/").at(-1), chats: 1 });
const EIGHT = [...WORKSPACES, more("notes", "notes"), more("menu", "clients/menu-board"), more("dots", "dotfiles"), more("maps", "maps"), more("print", "clients/print-shop"), more("lab", "lab")];

const side = (scene) => ({ surface: "desktop-chat/Side chat composer", ...scene });
const SIDE_TAB = { id: "side_1", kind: "side" };
const ASIDE = child("aside", "What does jitter do?", 4, { side: true, status: "completed" });
const ASIDE_TURNS = [turn("aside", 5, "What does jitter do?", "It spreads the tries out, so three windows that lost the same socket don't all come back in the same millisecond.")];
/** The reconnect chat with its side chat tab open, and the side chat's own feed. */
const beside = ({ sides = [ASIDE], asideRun = {}, asideTurns = ASIDE_TURNS, ...rest } = {}) => {
  const scene = thread({ steps: STEPS, children: sides, watch: { "desks.watch": bench(RETRY_ROW, SIDE_TAB) }, ...rest });
  const feed = {
    read_through: "1",
    chat: { id: ASIDE.id, title: ASIDE.title, folder: NYTE, held: false, parent: { chat: RETRY_ROW.id, run: "run_retry", call: "" } },
    turns: asideTurns,
    runs: [{ id: "run_aside", status: "completed", created_at: ago(5), ended_at: ago(4), ...asideRun }],
    inbox: [],
  };
  scene.server.watch["turns.watch"] = [{ when: { chat: ASIDE.id }, value: feed }, { when: {}, value: scene.server.watch["turns.watch"] }];
  scene.server.call["chats.read"] = [{ when: { chat: ASIDE.id }, value: feed }, { when: {}, value: scene.server.call["chats.read"] }];
  return scene;
};
const panel = (page) => page.getByRole("region", { name: "Side Chat" });
const sideField = (page) => panel(page).locator("[contenteditable]").last();
const inSide = (name) => (page) => panel(page).getByRole("button", { name, exact: true });

export default [
  // New chat composer
  {
    ...fresh(),
    ...start({
      name: "new-chat",
      steps: type(ASK),
      actions: { "new-chat.send": inComposer("Send Message"), "new-chat.workspace": button("Workspace: nyte"), "new-chat.branch": button("Branch: main") },
    }),
  },
  { ...fresh(), ...start({ name: "new-chat-empty" }) },
  { ...fresh({ watch: NO_MODELS }), ...start({ name: "new-chat-no-provider", steps: type(ASK), doc: "Send is off, with the reason Add a model provider first." }) },
  { ...fresh(), ...start({ name: "new-chat-starting", steps: async (page) => { await type(ASK)(page); await page.keyboard.press("Enter"); await settle(page); } }) },
  { ...fresh({ call: { "chats.create": { error: "The folder no longer exists." } } }), ...start({ name: "new-chat-start-failed", steps: async (page) => { await type(ASK)(page); await page.keyboard.press("Enter"); await settle(page); }, actions: { "new-chat.try-again": button("Try Again") } }) },
  {
    ...fresh({ call: { "chats.create": { error: "The folder no longer exists." } } }),
    ...start({ name: "new-chat-retrying", steps: async (page) => { await type(ASK)(page); await page.keyboard.press("Enter"); await settle(page); await page.evaluate(() => delete window.nyteScene.call["chats.create"]); await button("Try Again")(page).click(); await settle(page); } }),
  },
  { ...fresh({ state: AWAY.state }), ...start({ name: "new-chat-offline", steps: type(ASK) }) },

  // Answerer bar
  {
    ...fresh(),
    ...answerer({
      name: "answerer-bar",
      actions: { "answerer.chat": toggle("Chat"), "answerer.code": toggle("Studio"), "answerer.agent": toggle("Codex"), "answerer.manage": button("Harnesses and Agents") },
    }),
  },
  { ...fresh(), ...answerer({ name: "answerer-bar-agent", doc: "The picker then lists only that agent's models.", steps: async (page) => { await toggle("Claude Code")(page).click(); await settle(page); } }) },
  { ...fresh({ watch: ONLY_NYTE }), ...answerer({ name: "answerer-bar-nyte-only" }) },
  { ...fresh({ watch: NO_MODELS }), ...answerer({ name: "answerer-bar-needs-provider", doc: "Both are titled Add a model provider first, and can still be picked." }) },
  { ...fresh({ state: AWAY.state }), ...answerer({ name: "answerer-bar-offline" }) },

  // Harnesses and Agents menu
  { ...fresh(), ...harness({ name: "harness-menu", steps: openHarness, actions: { "harness-menu.switch": switchItem("OpenCode"), "harness-menu.set-up": item("Set Up Provider") } }) },
  { ...fresh({ watch: ONLY_NYTE }), ...harness({ name: "harness-menu-none", steps: openHarness }) },
  { ...fresh({ call: { "models.set_enabled": { error: "The server stopped answering." } } }), ...harness({ name: "harness-menu-switch-failed", steps: async (page) => { await openHarness(page); await switchItem("OpenCode")(page).click(); await settle(page, 700); } }) },

  // Workspace menu
  {
    ...fresh({ watch: { "workspaces.watch": { workspaces: EIGHT } } }),
    ...workspace({
      name: "workspace-menu",
      steps: openWorkspaces,
      actions: {
        "workspace-menu.home": folder("Home"),
        "workspace-menu.current": folder("nyte"),
        "workspace-menu.recent": folder(/^bakery-site/),
        "workspace-menu.more": item("More Workspaces"),
        "workspace-menu.open-folder": item("Open Folder…"),
      },
    }),
  },
  { ...fresh({ watch: { "workspaces.watch": { workspaces: EIGHT } } }), ...workspace({ name: "workspace-menu-more", steps: async (page) => { await openWorkspaces(page); await item("More Workspaces")(page).hover(); await settle(page, 700); } }) },
  { ...fresh({ folder: null }), ...workspace({ name: "workspace-menu-home", doc: "With no folder there is no branch.", steps: openWorkspaces }) },

  // Side chat composer
  {
    ...beside(),
    ...side({
      name: "side-composer",
      doc: "No Add to Message and no model. Typing / and @, pasting and dropping still work.",
      steps: async (page) => { await openBench(page); await sideField(page).click(); await page.keyboard.type("And the 250 ms?"); await settle(page); },
      actions: { "side-composer.field": sideField, "side-composer.send": inSide("Send Message") },
    }),
  },
  { ...beside({ asideRun: { status: "running", ended_at: undefined }, asideTurns: [open("aside", 1, "What does jitter do?", { run: "run_aside" })] }), ...side({ name: "side-composer-running", steps: openBench, actions: { "side-composer.stop": inSide("Stop Response") } }) },
  { ...beside({ sides: [] }), ...side({ name: "side-composer-first-question", doc: "No suggestions and no attachments until the side chat exists.", steps: openBench }) },
  { ...beside({ sides: [] }), ...side({ name: "side-composer-starting", steps: async (page) => { await openBench(page); await sideField(page).click(); await page.keyboard.type("What does jitter do?"); await page.keyboard.press("Enter"); await settle(page); } }) },
  {
    ...beside(),
    surface: "desktop-chat/Suggestion menu",
    name: "suggestions-side-chat",
    doc: "Only a side chat offers the conversation.",
    steps: async (page) => { await openBench(page); await sideField(page).click(); await page.keyboard.type("@"); await settle(page, 700); },
    actions: { "suggestions.pick-conversation": (page) => page.getByRole("option", { name: /^Current conversation/ }) },
  },
];
