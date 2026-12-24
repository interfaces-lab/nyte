import { CHATS, chatPane, NYTE, WORKSPACES } from "../sample.mjs";
import { BY_STATUS, FOLDERS, grid, homeChat, newChat, OLDER, shellWith, sidebarView, siteChat, win } from "../samples/shell.mjs";

const nav = (page) => page.locator("nav");
const inNav = (role, name) => (page) => nav(page).getByRole(role, { name, exact: true });
const item = (name, role = "menuitem") => (page) => page.getByRole(role, { name, exact: true });
const chats = (list, rest = {}) => ({ "chats.watch": { chats: list, pinned: [], more: false, ...rest } });
const folders = (list) => ({ "workspaces.watch": { workspaces: list } });
const folder = (name) => (page) => nav(page).locator("[data-list-header]").filter({ hasText: name });
const foldered = (name) => (page) => folder(name)(page).click({ button: "right" });

const on = (surface) => (name, rest) => ({ ...win, name, surface: `desktop-shell/${surface}`, ...rest });
const primary = on("Sidebar navigation");
const row = on("Folder row");
const menu = on("Folder row menu");
const draft = on("Draft row");
const view = on("Sidebar view menu");
const settled = on("Settled section");
const account = on("Account menu");

const THREE = shellWith({ watch: { ...folders([FOLDERS[1], FOLDERS[0], FOLDERS[2]]), ...chats([...CHATS, siteChat("log", "Transcribe the bird log", 600, { folder: FOLDERS[2].path })]) } });
const drafting = { ...shellWith({ watch: { "desks.watch": grid([[newChat()]]) } }) };
const HERE = { "nyte:composer:folder:v1": NYTE };

const type = async (page, text = "Draft a changelog for 0.4.4") => {
  await page.locator('[contenteditable="true"]').last().click();
  await page.keyboard.type(text);
  await nav(page).locator('[data-testid="draft-row"]').getByText(text).waitFor();
};

/** Opens the view menu, then the submenu named. */
const opened = (sub) => async (page) => {
  await page.getByRole("button", { name: "Customize sidebar" }).click();
  await page.getByRole("menu").first().waitFor();
  if (sub === undefined) return;
  await item(sub)(page).click();
  await page.getByRole("menu").nth(1).waitFor();
};

const github = (answer) => shellWith({ call: { "github.status": answer } });
const openAccount = (name) => (page) => nav(page).getByRole("button", { name, exact: true }).click();
const AVATAR = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#c9793f"/><circle cx="32" cy="25" r="12" fill="#fbe9d7"/><path d="M8 64c2-17 12-24 24-24s22 7 24 24z" fill="#fbe9d7"/></svg>`;
const serve = (request) => (request.url().includes("github.com/samnyte.png") ? { contentType: "image/svg+xml", body: AVATAR } : undefined);

export default [
  primary("nav-rows", {
    actions: {
      "nav.new-chat": (page) => nav(page).getByTestId("new-chat-button"),
      "nav.search": (page) => nav(page).getByTestId("search-button"),
      "nav.customize": (page) => nav(page).getByRole("button", { name: "Customize", exact: true }),
      "nav.settings": (page) => nav(page).getByRole("button", { name: /^Settings/u }),
    },
  }),
  primary("nav-new-chat-selected", {
    doc: "New Chat shows selected while the list below leaves drafts out.",
    storage: { ...HERE, ...sidebarView({ statuses: ["working"] }) },
    server: drafting,
    actions: { "nav.new-chat": (page) => nav(page).getByTestId("new-chat-button") },
  }),
  primary("nav-customize-selected", {
    server: shellWith({ watch: { "mcp.watch": { servers: [] } } }),
    steps: (page) => nav(page).getByRole("button", { name: "Customize", exact: true }).click(),
    actions: { "nav.customize": (page) => nav(page).getByRole("button", { name: "Customize", exact: true }) },
  }),

  row("folder-row", {
    doc: "New Chat and the chevron show on hover.",
    steps: (page) => folder("nyte")(page).hover(),
    actions: { "folder-row.toggle": folder("nyte"), "folder-row.menu": folder("nyte"), "folder-row.new-chat": inNav("button", "New Chat in nyte") },
  }),
  row("folder-row-collapsed", {
    doc: "The open chat's row stays in view.",
    storage: { "nyte.desktop.sidebar.folded.v1": ["ws_nyte"] },
    actions: { "folder-row.toggle": folder("nyte") },
  }),
  row("folder-row-pinned", { server: shellWith({ watch: folders([WORKSPACES[0], { ...WORKSPACES[1], pinned: true }].reverse()) }), actions: { "folder-row.toggle": folder("bakery-site") } }),
  row("folder-row-unavailable", {
    doc: "The folder isn't on disk. Its chats still open, and New Chat is disabled.",
    server: shellWith({ watch: folders([WORKSPACES[0], { ...WORKSPACES[1], exists: false }]) }),
    steps: (page) => folder("bakery-site")(page).hover(),
    actions: { "folder-row.new-chat": inNav("button", "New Chat in bakery-site") },
  }),
  row("folder-row-renaming", {
    steps: async (page) => {
      await foldered("bakery-site")(page);
      await item("Rename Folder…")(page).click();
    },
    actions: { "folder-row.rename-field": inNav("textbox", "Rename bakery-site") },
  }),
  row("folder-row-home", {
    doc: "Home lists chats outside every folder.",
    server: shellWith({ watch: chats([...CHATS, homeChat("trip", "Plan the Lisbon trip", 90)]) }),
    actions: { "folder-row.toggle": folder("Home") },
  }),

  menu("folder-menu", {
    server: THREE,
    steps: foldered("nyte"),
    actions: {
      "folder-menu.new-chat": item("New Chat"),
      "folder-menu.pin": item("Pin Folder"),
      "folder-menu.rename": item("Rename Folder…"),
      "folder-menu.move-up": item("Move Up"),
      "folder-menu.move-down": item("Move Down"),
      "folder-menu.mark-read": item("Mark All as Read"),
      "folder-menu.archive-all": item("Archive All Chats…"),
      "folder-menu.remove": item("Remove"),
    },
  }),
  menu("folder-menu-edge", {
    doc: "The first folder can't move up. With no unread chat, Mark All as Read is left out.",
    server: THREE,
    steps: foldered("bakery-site"),
    actions: { "folder-menu.move-up": item("Move Up") },
  }),
  menu("folder-menu-pinned", {
    doc: "The only pinned folder can't move.",
    server: shellWith({ watch: folders([{ ...WORKSPACES[1], pinned: true }, WORKSPACES[0]]) }),
    steps: foldered("bakery-site"),
    actions: { "folder-menu.pin": item("Unpin Folder") },
  }),
  menu("folder-menu-no-chats", { server: shellWith({ watch: folders(FOLDERS) }), steps: foldered("field-notes"), actions: {} }),
  menu("folder-menu-unavailable", {
    server: shellWith({ watch: folders([WORKSPACES[0], { ...WORKSPACES[1], exists: false }]) }),
    steps: foldered("bakery-site"),
    actions: { "folder-menu.new-chat": item("New Chat") },
  }),
  menu("folder-menu-home", {
    server: shellWith({ watch: chats([...CHATS, homeChat("trip", "Plan the Lisbon trip", 90)]) }),
    steps: foldered("Home"),
    actions: { "folder-menu.new-chat": item("New Chat"), "folder-menu.archive-all": item("Archive All Chats…"), "folder-menu.remove": item("Remove") },
  }),

  draft("draft-row", {
    storage: HERE,
    server: drafting,
    steps: async (page) => {
      await type(page);
      await nav(page).locator('[data-testid="draft-row"]').hover();
    },
    actions: {
      "draft-row.open": (page) => nav(page).locator('[data-testid="draft-row"]').getByRole("button").first(),
      "draft-row.delete": inNav("button", "Delete Draft: Draft a changelog for 0.4.4"),
    },
  }),
  draft("draft-row-untitled", { doc: "An empty new chat is listed too.", storage: HERE, server: drafting, actions: { "draft-row.open": (page) => nav(page).locator('[data-testid="draft-row"]').getByRole("button").first() } }),
  draft("draft-row-unfocused", {
    storage: HERE,
    server: shellWith({ watch: { "desks.watch": grid([[chatPane("chat_retry")], [newChat()]]) } }),
    steps: async (page) => {
      await type(page);
      await nav(page).getByText("Fix reconnect backoff").click();
    },
    actions: { "draft-row.open": (page) => nav(page).locator('[data-testid="draft-row"]').getByRole("button").first() },
  }),
  draft("draft-row-menu", {
    storage: HERE,
    server: drafting,
    steps: async (page) => {
      await type(page);
      await nav(page).locator('[data-testid="draft-row"]').click({ button: "right" });
    },
    actions: { "draft-row.menu-delete": item("Delete Draft") },
  }),

  view("view-menu", {
    steps: opened(),
    actions: {
      "view-menu.grouping": item("Grouping"),
      "view-menu.sort": item("Sort"),
      "view-menu.show": item("Show"),
      "view-menu.status": item("Status"),
      "view-menu.environment": item("Environment"),
      "view-menu.archived": item("Archived", "menuitemcheckbox"),
      "view-menu.collapse-all": item("Collapse All Projects"),
    },
  }),
  view("view-menu-filtered", { storage: sidebarView({ statuses: ["working"] }), steps: opened(), actions: { "view-menu.reset": item("Reset") } }),
  view("view-menu-by-status", { storage: BY_STATUS, steps: opened(), actions: { "view-menu.sort": item("Sort") } }),
  view("view-menu-grouping", {
    steps: opened("Grouping"),
    actions: {
      "view-menu.grouping-none": item("None", "menuitemradio"),
      "view-menu.grouping-project": item("Project", "menuitemradio"),
      "view-menu.grouping-updated": item("Updated", "menuitemradio"),
      "view-menu.grouping-environment": item("Environment", "menuitemradio"),
    },
  }),
  view("view-menu-sort", {
    steps: opened("Sort"),
    actions: {
      "view-menu.sort-created": item("Created", "menuitemradio"),
      "view-menu.sort-updated": item("Updated", "menuitemradio"),
      "view-menu.sort-status": item("Status", "menuitemradio"),
    },
  }),
  view("view-menu-show", { steps: opened("Show"), actions: { "view-menu.show-home": item("Home", "menuitemcheckbox"), "view-menu.show-updated": item("Updated", "menuitemcheckbox") } }),
  view("view-menu-status", {
    steps: opened("Status"),
    actions: {
      "view-menu.status-needs-you": item("Needs You", "menuitemcheckbox"),
      "view-menu.status-working": item("Working", "menuitemcheckbox"),
      "view-menu.status-stopped": item("Stopped", "menuitemcheckbox"),
      "view-menu.status-draft": item("Draft", "menuitemcheckbox"),
      "view-menu.status-settled": item("Settled", "menuitemcheckbox"),
    },
  }),
  view("view-menu-environment", {
    doc: "Every chat counts as Local, so Cloud alone empties the list.",
    steps: opened("Environment"),
    actions: { "view-menu.environment-cloud": item("Cloud", "menuitemcheckbox"), "view-menu.environment-local": item("Local", "menuitemcheckbox") },
  }),

  settled("settled-collapsed", { storage: BY_STATUS, actions: { "settled.toggle": (page) => nav(page).getByRole("button", { name: /^Settled/u }) } }),
  settled("settled-expanded", {
    storage: { ...BY_STATUS, "nyte.desktop.sidebar.settled-open.v1": true },
    server: shellWith({ watch: chats([...CHATS, ...OLDER]) }),
    steps: async (page) => {
      const more = nav(page).getByRole("button", { name: /^Show \d+ More$/u });
      await more.scrollIntoViewIfNeeded();
    },
    actions: { "settled.toggle": (page) => nav(page).getByRole("button", { name: /^Settled/u }), "settled.show-more": (page) => nav(page).getByRole("button", { name: /^Show \d+ More$/u }) },
  }),
  settled("settled-partial", {
    doc: "The count ends in + while older chats are not loaded.",
    storage: BY_STATUS,
    server: shellWith({ watch: chats([...CHATS, ...OLDER], { more: true }) }),
    actions: { "settled.toggle": (page) => nav(page).getByRole("button", { name: /^Settled/u }) },
  }),

  account("account-menu", {
    server: github({ gh: "ready", login: "samnyte" }),
    serve,
    pictures: ["nav img"],
    steps: openAccount("samnyte"),
    actions: {
      "account.open": inNav("button", "samnyte"),
      "account.check-updates": item("Check for Updates…"),
      "account.github-profile": item("samnyte"),
      "account.feedback": item("Give Feedback"),
    },
  }),
  account("account-menu-signed-out", { server: github({ gh: "signed_out" }), steps: openAccount("Studio"), actions: { "account.github-sign-in": item("Sign In to GitHub…") } }),
  account("account-menu-cli-missing", { steps: openAccount("Studio"), actions: { "account.github-install": item("Install GitHub CLI") } }),
  account("account-menu-unknown", { doc: "GitHub hasn't answered.", server: github({ gh: "failed" }), steps: openAccount("Studio"), actions: {} }),
  account("account-menu-no-avatar", { server: github({ gh: "ready", login: "samnyte" }), actions: { "account.open": inNav("button", "samnyte") } }),
  account("account-menu-no-name", {
    server: { ...github({ gh: "failed" }), state: { kind: "open", server: { id: "server", name: "", version: "0.4.4", build: "1", schema: "s" }, fit: "fits" } },
    actions: { "account.open": inNav("button", "This Mac") },
  }),
];
