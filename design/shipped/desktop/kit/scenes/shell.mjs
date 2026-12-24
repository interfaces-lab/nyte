import { ago, chat, CHATS } from "../sample.mjs";
import { BY_STATUS, MARKED, MARKED_RECORDS, OLDER, shellWith, sidebarView, siteChat, win } from "../samples/shell.mjs";

const row = (page, title) => page.locator("nav").getByText(title, { exact: true });
const item = (name) => (page) => page.getByRole("menuitem", { name });
const inNav = (role, name) => (page) => page.locator("nav").getByRole(role, { name, exact: true });
const chats = (list, rest = {}) => ({ "chats.watch": { chats: list, pinned: [], more: false, ...rest } });

/** Opens the menu of a chat's row. */
const menuOf = (title) => (page) => row(page, title).click({ button: "right" });
const open = (page) => page.locator('[data-testid="chat-row"]').getByRole("button").first();

const list = (name, rest) => ({ ...win, name, surface: "desktop-shell/Sidebar chat list", ...rest });
const rows = (name, rest) => ({ ...win, name, surface: "desktop-shell/Chat row", ...rest });
const menu = (name, rest) => ({ ...win, name, surface: "desktop-shell/Chat row menu", ...rest });

const marked = shellWith({ watch: { ...chats(MARKED), "activity.watch": { records: MARKED_RECORDS } } });
const RELEASED = [...CHATS.slice(0, 3), chat("icons", "Swap the tray icons", 75, { status: "stopped" }), ...CHATS.slice(3)];
const PINNED = [chat("cold", "Benchmark cold start", 180, { pinned: true }), siteChat("photos", "Compress the bread photos", 2880, { pinned: true })];

export default [
  {
    ...win,
    name: "chat-window",
    surface: "desktop-shell/Sidebar chat list",
    doc: "The dot on Show by status counts chats that need you.",
    actions: {
      "list.section-toggle": inNav("button", "Projects"),
      "list.show-by-status": (page) => page.getByRole("button", { name: /^Show by status/u }),
      "list.customize-sidebar": inNav("button", "Customize sidebar"),
      "list.open-folder": inNav("button", "Open folder"),
    },
  },
  list("list-flat", { doc: "Grouping None.", storage: sidebarView({ grouping: "none" }), actions: { "list.section-toggle": inNav("button", "Chats") } }),
  list("list-by-status", {
    storage: BY_STATUS,
    server: marked,
    actions: { "list.section-toggle": inNav("button", "Status"), "list.show-by-status": inNav("button", "Show by status") },
  }),
  list("list-by-status-empty", {
    storage: BY_STATUS,
    server: shellWith({ watch: { ...chats([CHATS[1], ...CHATS.slice(3)].map((one) => ({ ...one, unread: false }))) } }),
    actions: {},
  }),
  list("list-grouped-updated", {
    storage: sidebarView({ grouping: "updated" }),
    server: shellWith({ watch: chats([...CHATS, chat("yesterday", "Trim the launch path", 26 * 60), chat("week", "Name the build artifacts", 5 * 1440), chat("month", "Pair the iPhone app", 20 * 1440), chat("older", "Drop the old updater", 60 * 1440)]) }),
    steps: (page) => page.getByRole("button", { name: "Show 4 More" }).click(),
    actions: {},
  }),
  list("list-grouped-environment", { doc: "Every chat counts as Local.", storage: sidebarView({ grouping: "environment" }), actions: {} }),
  list("list-collapsed", { steps: (page) => page.getByRole("button", { name: "Projects", exact: true }).click(), actions: { "list.section-toggle": inNav("button", "Projects") } }),
  list("list-pinned", { server: shellWith({ watch: chats(CHATS.filter(({ id }) => !PINNED.some((one) => one.id === id)), { pinned: PINNED }) }), actions: {} }),
  list("list-filtered-empty", {
    doc: "Each open folder says the same.",
    storage: sidebarView({ statuses: ["stopped"] }),
    actions: { "list.clear-filters": inNav("button", "Clear Filters"), "list.customize-sidebar": inNav("button", "Customize sidebar") },
  }),
  list("list-folder-empty", {
    doc: "The folder's only chat is pinned.",
    server: shellWith({ watch: chats(CHATS.slice(0, 5), { pinned: [siteChat("order", "Order form validation", 40, { pinned: true })] }) }),
    actions: {},
  }),
  list("list-more", {
    server: shellWith({ watch: chats([...CHATS, ...OLDER]) }),
    actions: { "list.show-more": (page) => page.locator("nav").getByRole("button", { name: /^Show \d+ More$/u }) },
  }),

  rows("chat-row", {
    doc: "Pin and Archive show on hover. A chat that stopped or needs you has Settle in place of Pin.",
    steps: (page) => row(page, "Benchmark cold start").hover(),
    actions: {
      "chat-row.open": (page) => page.locator('[data-chat-id="chat_cold"]').getByRole("button").first(),
      "chat-row.open-beside": (page) => page.locator('[data-chat-id="chat_cold"]').getByRole("button").first(),
      "chat-row.warm": (page) => page.locator('[data-chat-id="chat_cold"]').getByRole("button").first(),
      "chat-row.rename-start": (page) => page.locator('[data-chat-id="chat_cold"]').getByRole("button").first(),
      "chat-row.drag": (page) => page.locator('[data-chat-id="chat_cold"]').getByRole("button").first(),
      "chat-row.menu": (page) => page.locator('[data-chat-id="chat_cold"]').getByRole("button").first(),
      "chat-row.pin": inNav("button", "Pin Benchmark cold start"),
      "chat-row.archive": inNav("button", "Archive Benchmark cold start"),
    },
  }),
  rows("chat-row-settle", {
    server: shellWith({ watch: chats(RELEASED) }),
    steps: (page) => row(page, "Swap the tray icons").hover(),
    actions: { "chat-row.settle": inNav("button", "Settle Swap the tray icons"), "chat-row.archive": inNav("button", "Archive Swap the tray icons") },
  }),
  rows("chat-row-marks", {
    doc: "Working, unread, waiting for you, retrying, running in background, failed, stopped, settled and untitled.",
    storage: sidebarView({ grouping: "none" }),
    server: marked,
    actions: {},
  }),
  rows("chat-row-status", { doc: "In Show by Status, each row names its project and state.", storage: BY_STATUS, server: marked, actions: { "chat-row.open": open } }),
  rows("chat-row-pinned", {
    server: shellWith({ watch: chats(CHATS.filter(({ id }) => !PINNED.some((one) => one.id === id)), { pinned: PINNED }) }),
    steps: (page) => row(page, "Benchmark cold start").first().hover(),
    actions: { "chat-row.pin": inNav("button", "Unpin Benchmark cold start") },
  }),
  rows("chat-row-renaming", {
    steps: (page) => row(page, "Benchmark cold start").dblclick(),
    actions: { "chat-row.rename-field": inNav("textbox", "Rename Benchmark cold start") },
  }),
  rows("chat-row-archived", {
    doc: "The Archived filter is on.",
    storage: sidebarView({ archived: true }),
    server: shellWith({ call: { "chats.list": { chats: [chat("order_old", "Port the old icons", 4000, { archived: true }), chat("zoom", "Remember zoom per window", 6200, { archived: true })] } } }),
    steps: (page) => row(page, "Port the old icons").hover(),
    actions: { "chat-row.archive": inNav("button", "Restore Port the old icons") },
  }),

  {
    ...win,
    name: "chat-row-menu",
    surface: "desktop-shell/Chat row menu",
    steps: menuOf("Benchmark cold start"),
    actions: {
      "chat-menu.open-side": item("Open to the Side"),
      "chat-menu.pin": item("Pin Chat"),
      "chat-menu.rename": item("Rename Chat…"),
      "chat-menu.archive": item("Archive Chat"),
      "chat-menu.delete": item("Delete Chat…"),
    },
  },
  menu("chat-row-menu-settle", { server: shellWith({ watch: chats(RELEASED) }), steps: menuOf("Swap the tray icons"), actions: { "chat-menu.settle": item("Settle Chat") } }),
  menu("chat-row-menu-pinned", {
    server: shellWith({ watch: chats(CHATS.filter(({ id }) => !PINNED.some((one) => one.id === id)), { pinned: PINNED }) }),
    steps: (page) => row(page, "Benchmark cold start").first().click({ button: "right" }),
    actions: { "chat-menu.pin": item("Unpin Chat") },
  }),
  menu("chat-row-menu-archived", {
    storage: sidebarView({ archived: true }),
    server: shellWith({ call: { "chats.list": { chats: [chat("order_old", "Port the old icons", 4000, { archived: true })] } } }),
    steps: menuOf("Port the old icons"),
    actions: { "chat-menu.archive": item("Restore Chat") },
  }),

  {
    ...win,
    name: "delete-chat-dialog",
    surface: "desktop-shell/Delete Chat dialog",
    steps: async (page) => {
      await row(page, "Benchmark cold start").click({ button: "right" });
      await item("Delete Chat…")(page).click();
    },
    actions: {
      "delete-chat.cancel": (page) => page.getByRole("button", { name: "Cancel" }),
      "delete-chat.confirm": (page) => page.getByRole("alertdialog").getByRole("button", { name: "Delete Chat" }),
    },
  },
  {
    ...win,
    name: "delete-chat-failed",
    surface: "desktop-shell/Delete Chat dialog",
    doc: "The dialog has closed, and the chat stays.",
    server: shellWith({ call: { "chats.delete": { error: "The chat's folder is locked." } } }),
    steps: async (page) => {
      await row(page, "Benchmark cold start").click({ button: "right" });
      await item("Delete Chat…")(page).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "Delete Chat" }).click();
      await page.getByText("Couldn't delete the chat.").waitFor();
    },
    actions: {},
  },
];
