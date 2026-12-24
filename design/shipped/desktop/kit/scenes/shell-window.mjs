import { SPLASH_MARKUP } from "../../../../../apps/desktop/src/shared/splash.ts";
import { ago, base, bridge, CHATS, NYTE, WORKSPACES } from "../sample.mjs";
import { ASK, goAway, grid, hosted, newChat, say, shellServer, shellWith, tell, win } from "../samples/shell.mjs";

const on = (surface) => (name, rest) => ({ ...win, name, surface: `desktop-shell/${surface}`, ...rest });
const search = on("Search palette");
const frame = on("Window frame");
const keys = on("Keyboard shortcuts in a Nyte window");
const browser = on("Browser page keys");
const toast = on("Toasts");
/** The inventory's Connection banner and Launch splash have no actions, so coverage doesn't count them as surfaces. They are drawn with the window they cover. */
const banner = (name, rest) => frame(name, { doc: "Connection banner. It has no controls.", ...rest });
const trust = on("Trust Folder dialog");
const remove = on("Remove folder dialog");
const about = on("About dialog");

const nav = (page) => page.locator("nav");
const chats = (list, rest = {}) => ({ "chats.watch": { chats: list, pinned: [], more: false, ...rest } });
const item = (name) => (page) => page.getByRole("menuitem", { name, exact: true });
const mac = (rest) => ({ ...win.bridge, nyteShell: { ...bridge.nyteShell, ...rest } });
const HERE = { "nyte:composer:folder:v1": NYTE };

const palette = (page) => page.locator('[data-slot="command-popup"]');
const opened = (text) => async (page) => {
  await page.keyboard.press("Meta+k");
  await palette(page).waitFor();
  if (text !== undefined) await page.keyboard.type(text);
  await page.waitForTimeout(200);
};
const tabbed = (name, text) => async (page) => {
  await opened()(page);
  await page.getByRole("tab", { name, exact: true }).click();
  if (text !== undefined) {
    await palette(page).getByRole("combobox").click();
    await page.keyboard.type(text);
  }
};
const tab = (name) => (page) => page.getByRole("tab", { name, exact: true });
const option = (name) => (page) => palette(page).getByRole("option", { name });

const toastOf = (text) => (page) => page.locator('[data-slot="toast"]').filter({ hasText: text });
const inToast = (name) => (page) => page.locator('[data-slot="toast"]').getByRole("button", { name, exact: true });
/** Hidden from assistive technology until the stack has focus. */
const dismiss = (page) => page.locator('[data-slot="toast"] [aria-label="Dismiss notification"]');
const copyError = (page) => page.locator('[data-slot="toast"] button', { hasText: "Copy error" });
const shown = (text) => (page) => toastOf(text)(page).first().waitFor();
const archive = (title) => async (page) => {
  await nav(page).getByText(title, { exact: true }).hover();
  await nav(page)
    .getByRole("button", { name: `Archive ${title}` })
    .click();
};
const ended = (status) => async (page) => {
  await say(page, "chats.watch", { ...shellServer.watch["chats.watch"], chats: [{ ...CHATS[0], status, updated_at: ago(0) }, ...CHATS.slice(1)] });
  await shown(CHATS[0].title)(page);
};
const ALERTS = {
  settings: [{ id: "notifications.when", title: "Notify me when", type: "multiple", source: "nyte", value: ["waiting", "failed", "done"] }],
  sections: [],
};

const removing = async (page) => {
  await nav(page).locator("[data-list-header]").filter({ hasText: "bakery-site" }).click({ button: "right" });
  await item("Remove")(page).click();
};
const confirmed = async (page) => {
  await removing(page);
  await page.getByRole("button", { name: "Remove Folder" }).click();
  await page.waitForTimeout(300);
};
const UNTRUSTED = shellWith({
  watch: {
    "catalog.watch": { trusted: false, context_files: [], skills: [] },
    "workspaces.watch": { workspaces: [{ ...WORKSPACES[0], trusted: false }, WORKSPACES[1]] },
  },
  call: { "files.stat": { exists: true } },
});

const APP = { name: "Nyte", version: "0.4.4", os: "macOS 26.1", arch: "arm64", electron: "39.2.7", chrome: "142" };
const openAbout = async (page) => {
  await tell(page, "onMenuCommand", "about");
  await page.getByRole("dialog").waitFor();
};
const clipboard = (works) => async (page) => {
  await win.before(page);
  await page.addInitScript((ok) => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: () => (ok ? Promise.resolve() : Promise.reject(new Error("Denied"))),
        write: () => (ok ? Promise.resolve() : Promise.reject(new Error("Denied"))),
      },
    });
  }, works);
};

const resize = (page) => page.getByRole("separator", { name: "Resize sidebar" });
const hideSidebar = async (page) => {
  await page.keyboard.press("Meta+b");
  await page.waitForTimeout(400);
};
const NEEDS = shellWith({ watch: { "activity.watch": { records: [ASK] } } });

/** One moment of the splash's four moons, a quarter turn apart. */
const SPLASH = `<div style="width:1280px;height:800px;display:grid;place-items:center;background:var(--nyte-bg-chrome)"><div style="position:relative;width:56px;height:56px;color:oklch(0.5 0 0)">${[
  ...SPLASH_MARKUP.matchAll(/<svg.*?<\/svg>/gu),
]
  .map(
    ([svg], index) =>
      `<div style="position:absolute;inset:0;width:56px;height:56px;opacity:${String([1, 0.76, 0.52, 0.28][index])}">${svg.replace("<svg ", '<svg width="56" height="56" ')}</div>`,
  )
  .join("")}</div></div>`;

const url = "https://bakery.example/order";
const PAGE = {
  url,
  title: "Order bread",
  loading: false,
  canGoBack: true,
  canGoForward: false,
  secure: "https",
  blocking: "on",
  blocked: 0,
  agentHolders: 0,
  shared: false,
  emulation: { device: null, scheme: null },
  fullscreen: false,
  deniedPermissions: [],
  design: { on: false, views: { xray: false, rulers: false, grid: false, contrast: false, comment: false } },
};
const PAGED = {
  ...grid([[{ kind: "chat", chat: "chat_order" }]]).desks[0],
  benches: [
    {
      folder: WORKSPACES[1].path,
      tabs: [{ id: "bench_page", kind: "browser", state: { url, surface: "surface_1" } }],
      layout: { root: { kind: "pane", id: "bench_pane", content: "bench_page" } },
    },
  ],
};

export default [
  search("search-palette", {
    steps: async (page) => {
      await nav(page).getByTestId("search-button").click();
      await palette(page).waitFor();
      await page.waitForTimeout(200);
    },
    actions: {
      "search.input": (page) => palette(page).getByRole("combobox"),
      "search.navigate": null,
      "search.close": null,
      "search.tab-all": tab("All"),
      "search.tab-chats": tab("Chats"),
      "search.tab-actions": tab("Actions"),
      "search.tab-settings": tab("Settings"),
      "search.chat": option(/^Fix reconnect backoff/u),
    },
  }),
  search("search-palette-actions", {
    steps: tabbed("Actions"),
    actions: { "search.new-chat": option(/^New Chat/u), "search.open-folder": option(/^Open Folder…/u) },
  }),
  search("search-palette-settings", {
    doc: "Providers opens the page titled Models, and Server the page titled Nyte Server.",
    steps: tabbed("Settings"),
    actions: {
      "search.settings": option(/^Settings/u),
      "search.appearance": option("Appearance"),
      "search.providers": option("Providers"),
      "search.server": option("Server"),
      "search.usage": option("Usage"),
    },
  }),
  search("search-palette-results", { steps: opened("re"), actions: { "search.chat": option(/^Fix reconnect backoff/u) } }),
  search("search-palette-actions-first", {
    doc: "Actions come first when they match better.",
    steps: opened("new"),
    actions: { "search.new-chat": option(/^New Chat/u) },
  }),
  search("search-palette-no-match", { steps: opened("lighthouse"), actions: { "search.clear": null } }),
  search("search-palette-no-match-chats", { doc: "The first words follow the tab.", steps: tabbed("Chats", "lighthouse"), actions: {} }),
  search("search-palette-no-chats", {
    server: shellWith({ watch: { ...chats([]), "desks.watch": grid([[newChat()]]) } }),
    steps: tabbed("Chats"),
    actions: {},
  }),

  frame("window-frame", {
    doc: "macOS draws the window's three buttons in the empty corner. The window's title is the chat's title, then Nyte.",
    actions: {
      "frame.toggle-sidebar": (page) => page.getByRole("button", { name: "Hide sidebar" }),
      "frame.switch-nyte": (page) => page.getByRole("group", { name: "Window" }).getByRole("button", { name: "Nyte", exact: true }),
      "frame.switch-code": (page) => page.getByRole("group", { name: "Window" }).getByRole("button", { name: "Nyte Code", exact: true }),
      "frame.resize-sidebar": resize,
      "frame.resize-sidebar-step": resize,
      "frame.resize-sidebar-reset": resize,
      "frame.move-window": null,
    },
  }),
  frame("window-frame-hidden", { steps: hideSidebar, actions: { "frame.toggle-sidebar": (page) => page.getByRole("button", { name: "Show sidebar" }) } }),
  frame("window-frame-floating", {
    doc: "The pointer is at the left edge.",
    steps: async (page) => {
      await hideSidebar(page);
      await page.mouse.move(300, 400);
      await page.mouse.move(3, 400, { steps: 4 });
      await page.waitForTimeout(800);
    },
    actions: { "frame.float-sidebar": null },
  }),
  frame("window-frame-attention", {
    server: NEEDS,
    steps: hideSidebar,
    actions: { "frame.toggle-sidebar": (page) => page.getByRole("button", { name: "Show sidebar, a chat needs you" }) },
  }),
  frame("window-frame-inactive", { doc: "Another app is in front.", steps: (page) => tell(page, "onActiveChange", false), actions: {} }),
  frame("window-frame-fullscreen", {
    doc: "Full screen has no window buttons.",
    steps: async (page) => {
      await tell(page, "onFullscreenChange", true);
      await hideSidebar(page);
    },
    actions: {},
  }),
  frame("window-frame-wide", {
    doc: "The sidebar at its widest, 420 px.",
    storage: { "nyte.desktop.sidebar-width.v1": 420 },
    actions: { "frame.resize-sidebar": resize },
  }),
  frame("window-frame-small", { doc: "The smallest window, 500 by 520 px.", width: 500, height: 520, actions: {} }),
  {
    ...base,
    server: shellServer,
    name: "window-frame-no-switch",
    surface: "desktop-shell/Window frame",
    doc: "Outside the desktop app there is no window switch.",
    actions: {},
  },

  keys("window-keys", {
    doc: "Nothing is drawn for these. The menu bar binds most of the same keys.",
    actions: Object.fromEntries(
      [
        "new-chat",
        "toggle-sidebar",
        "search",
        "focus-composer",
        "settings",
        "split-right",
        "split-down",
        "toggle-workbench",
        "type-to-compose",
        "focus-toasts",
      ].map((id) => [`keys.${id}`, null]),
    ),
  }),
  keys("window-keys-customize", {
    doc: "While Customize is open, the split and close keys do nothing.",
    server: shellWith({ watch: { "mcp.watch": { servers: [] } } }),
    steps: (page) => nav(page).getByRole("button", { name: "Customize", exact: true }).click(),
    actions: {},
  }),

  browser("browser-keys", {
    doc: "The page gets each key first. A shortcut it leaves alone runs these.",
    server: shellWith({
      watch: {
        "desks.watch": { desks: [PAGED] },
        "git.watch": { cursor: "1", repository: { root: WORKSPACES[1].path, branch: "main", head: "91c0f2aa" }, files: [] },
      },
    }),
    bridge: { ...win.bridge, nyteBrowser: { guests: [{ surface: "surface_1", partition: "", generation: 1, painting: true }], history: [], open: PAGE } },
    steps: async (page) => {
      await page.getByRole("button", { name: "Open workbench panel" }).click();
      await page.waitForTimeout(600);
    },
    actions: Object.fromEntries(
      [
        "back",
        "forward",
        "reload",
        "hard-reload",
        "focus-address",
        "find",
        "find-next",
        "find-previous",
        "bookmark",
        "history",
        "zoom-in",
        "zoom-out",
        "zoom-reset",
        "devtools",
        "design-mode",
      ].map((id) => [`browser-keys.${id}`, null]),
    ),
  }),

  toast("toast-archived", {
    server: shellWith({ call: { "chats.archive": {} } }),
    steps: async (page) => {
      await archive("Benchmark cold start")(page);
      await shown("1 chat archived")(page);
    },
    actions: { "toast.undo-archive": inToast("Undo"), "toast.dismiss": dismiss, "toast.swipe": toastOf("1 chat archived") },
  }),
  toast("toast-archived-several", {
    doc: "One toast counts every chat archived while it shows.",
    server: shellWith({ call: { "chats.archive": {} } }),
    steps: async (page) => {
      await nav(page).locator("[data-list-header]").filter({ hasText: "nyte" }).click({ button: "right" });
      await item("Archive All Chats…")(page).click();
      await shown("5 chats archived")(page);
    },
    actions: { "toast.undo-archive": inToast("Undo") },
  }),
  toast("toast-chat-failed", {
    doc: "Shown for 10 s, unless the chat is already open.",
    steps: ended("failed"),
    actions: { "toast.open-chat": inToast("Open Chat"), "toast.copy-error": copyError },
  }),
  toast("toast-chat-done", {
    doc: "Only when Done is on in Notifications.",
    server: shellWith({ watch: { "settings.watch": ALERTS } }),
    steps: ended("completed"),
    actions: { "toast.open-chat": inToast("Open Chat") },
  }),
  toast("toast-asks", {
    doc: "A question from outside any chat. It stays until it is answered.",
    server: shellWith({
      watch: {
        "activity.watch": {
          records: [{ id: "act_mcp", app: "linear", state: "blocked", title: "Linear needs you to sign in", msg: "Its tools are off until then." }],
        },
      },
    }),
    steps: shown("Linear needs you to sign in"),
    actions: {},
  }),
  toast("toast-update-ready", {
    bridge: mac({ getUpdates: { version: "0.4.4", channel: "stable", state: { kind: "ready", version: "0.4.5" } } }),
    steps: shown("Nyte 0.4.5 is ready"),
    actions: { "toast.restart-nyte": inToast("Restart Nyte") },
  }),
  toast("toast-restart-failed", {
    bridge: mac({
      getUpdates: { version: "0.4.4", channel: "stable", state: { kind: "ready", version: "0.4.5" } },
      restartToUpdate: { $fails: "The update couldn't be read." },
    }),
    steps: async (page) => {
      await inToast("Restart Nyte")(page).click();
      await shown("Couldn't restart Nyte")(page);
    },
    actions: {},
  }),
  toast("toast-server-restarting", {
    doc: "With motion on, a moon's shadow also crosses the window.",
    steps: async (page) => {
      await tell(page, "onServerUpdateChange", { kind: "restarting" });
      await shown("Restarting the server…")(page);
      await page.waitForTimeout(500);
    },
    actions: {},
  }),
  toast("toast-server-back", {
    steps: async (page) => {
      await tell(page, "onServerUpdateChange", { kind: "restarting" });
      await page.waitForTimeout(300);
      await tell(page, "onServerUpdateChange", { kind: "current" });
      await shown("The server is back")(page);
      await page.waitForTimeout(900);
    },
    actions: {},
  }),
  toast("toast-stack", {
    doc: "At most three at once. The pointer over them spreads the stack.",
    server: shellWith({
      call: { "chats.archive": {}, "workspaces.update": { error: "The folder is gone." }, "chats.delete": { error: "The chat's folder is locked." } },
    }),
    steps: async (page) => {
      await nav(page).locator("[data-list-header]").filter({ hasText: "bakery-site" }).click({ button: "right" });
      await item("Pin Folder")(page).click();
      await shown("Couldn't change the folder.")(page);
      for (const title of ["Port sidebar tokens", "Order form validation"]) {
        await nav(page).getByText(title, { exact: true }).click({ button: "right" });
        await item("Delete Chat…")(page).click();
        await page.getByRole("alertdialog").getByRole("button", { name: "Delete Chat" }).click();
        await page.waitForTimeout(300);
      }
      await archive("Benchmark cold start")(page);
      await shown("1 chat archived")(page);
      await toastOf("1 chat archived")(page).hover();
      await page.waitForTimeout(400);
    },
    actions: { "toast.dismiss": dismiss },
  }),
  toast("toast-error-copied", {
    before: clipboard(true),
    server: shellWith({ call: { "chats.delete": { error: "The chat's folder is locked." } } }),
    steps: async (page) => {
      await nav(page).getByText("Port sidebar tokens", { exact: true }).click({ button: "right" });
      await item("Delete Chat…")(page).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "Delete Chat" }).click();
      await page.getByText("Copy error").click();
    },
    actions: { "toast.copy-error": (page) => page.locator('[data-slot="toast"]').getByRole("button").first() },
  }),
  toast("toast-remove-failed", {
    doc: "After Don't ask again, a folder that can't be removed says so here.",
    storage: { "nyte.desktop.confirm.remove-folder.v1": false },
    server: shellWith({ call: { "workspaces.remove": { kind: "busy" } } }),
    steps: async (page) => {
      await removing(page);
      await shown("Couldn't remove bakery-site")(page);
    },
    actions: {},
  }),

  banner("banner-reconnecting", { server: shellWith({ state: hosted() }), steps: goAway, actions: {} }),
  banner("banner-unstable", { server: shellWith({ state: hosted() }), steps: (page) => goAway(page, { unstable: true }), actions: {} }),
  banner("banner-refused", {
    server: shellWith({ state: hosted() }),
    steps: (page) => goAway(page, { kind: "refused", reason: "unpaired", message: "This device isn't paired with Studio." }),
    actions: {},
  }),
  banner("banner-closed", { server: shellWith({ state: hosted() }), steps: (page) => goAway(page, { kind: "closed" }), actions: {} }),
  banner("banner-update-client", { server: shellWith({ state: { ...hosted(), fit: "update_client" } }), actions: {} }),
  banner("banner-update-server", { server: shellWith({ state: { ...hosted(), fit: "update_server" } }), actions: {} }),

  trust("trust-folder", {
    server: UNTRUSTED,
    steps: (page) => page.getByRole("dialog").waitFor(),
    actions: {
      "trust.not-now": (page) => page.getByRole("button", { name: "Not Now" }),
      "trust.accept": (page) => page.getByRole("dialog").getByRole("button", { name: "Trust Folder" }),
    },
  }),
  trust("trust-folder-new-chat", {
    doc: "New Chat and the window each draw this dialog, so two lie on top of each other.",
    storage: HERE,
    server: { ...UNTRUSTED, watch: { ...UNTRUSTED.watch, "desks.watch": grid([[newChat()]]) } },
    steps: (page) => page.locator('[role="dialog"]').nth(1).waitFor(),
    actions: { "trust.accept": (page) => page.locator('[role="dialog"]').last().locator("button", { hasText: "Trust Folder" }) },
  }),
  trust("trust-folder-failed", {
    doc: "The dialog has closed, and the folder stays untrusted.",
    server: { ...UNTRUSTED, call: { ...UNTRUSTED.call, "workspace.trust": { error: "The host couldn't save that." } } },
    steps: async (page) => {
      await page.getByRole("dialog").getByRole("button", { name: "Trust Folder" }).click();
      await shown("Couldn't trust this folder")(page);
    },
    actions: {},
  }),

  remove("remove-folder", {
    steps: removing,
    actions: {
      "remove-folder.dont-ask": (page) => page.getByRole("checkbox", { name: "Don't ask again" }),
      "remove-folder.cancel": (page) => page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }),
      "remove-folder.confirm": (page) => page.getByRole("button", { name: "Remove Folder" }),
    },
  }),
  remove("remove-folder-pending", { steps: confirmed, actions: {} }),
  remove("remove-folder-busy", {
    server: shellWith({ call: { "workspaces.remove": { kind: "busy" } } }),
    steps: confirmed,
    actions: { "remove-folder.confirm": (page) => page.getByRole("button", { name: "Remove Folder" }) },
  }),
  remove("remove-folder-error", {
    server: shellWith({ call: { "workspaces.remove": { error: "The host couldn't save that." } } }),
    steps: confirmed,
    actions: { "remove-folder.confirm": (page) => page.getByRole("button", { name: "Remove Folder" }) },
  }),

  about("about-dialog", {
    bridge: mac({ getAppInfo: APP }),
    steps: openAbout,
    actions: {
      "about.close": (page) => page.getByRole("button", { name: "Close About" }),
      "about.copy": (page) => page.getByRole("button", { name: "Copy version info" }),
    },
  }),
  about("about-dialog-copied", {
    bridge: mac({ getAppInfo: APP }),
    before: clipboard(true),
    steps: async (page) => {
      await openAbout(page);
      await page.getByRole("button", { name: "Copy version info" }).click();
    },
    actions: { "about.copy": (page) => page.getByRole("button", { name: "Copied" }) },
  }),
  about("about-dialog-copy-failed", {
    bridge: mac({ getAppInfo: APP }),
    before: clipboard(false),
    steps: async (page) => {
      await openAbout(page);
      await page.getByRole("button", { name: "Copy version info" }).click();
      await page.getByText("Couldn't copy version info.").waitFor();
    },
    actions: {},
  }),

  {
    name: "launch-splash",
    surface: "desktop-shell/Window frame",
    doc: "Launch splash. The four moons light in turn. The splash fades into the window over 150 ms, after 3 s at most.",
    markup: SPLASH,
    actions: {},
  },
];
