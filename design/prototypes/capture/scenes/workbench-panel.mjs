// The workbench around its tabs: the rail, the panel, its tab strip, groups and menus.
import { chatPane, CHATS, desk, NYTE, transcript, turn } from "../sample.mjs";
import {
  bench, BRANCH, changesTab, fileTab, openWorkbench, split, stack, status, tab, THREAD, withBench,
} from "../samples/workbench.mjs";

const RAIL = "desktop-workbench/Workbench rail";
const COMPACT = "desktop-workbench/Compact workbench rail";
const PANEL = "desktop-workbench/Workbench panel";
const STRIP = "desktop-workbench/Workbench tab strip";
const NEW_TAB = "desktop-workbench/New workbench tab menu";
const TAB_MENU = "desktop-workbench/Workbench tab menu";
const GROUP = "desktop-workbench/Workbench group";
const MORE = "desktop-workbench/More tabs menu";

const button = (name, exact = true) => (page) => page.getByRole("button", { name, exact });
const item = (name) => (page) => page.getByRole("menuitem", { name, exact: true });
const rail = (page) => page.getByRole("navigation", { name: "Workbench navigation" });
const railRow = (name) => (page) => rail(page).getByRole("button", { name });
const panel = (page) => page.locator("[data-nyte-workbench]");
const strip = (page) => page.getByRole("tablist", { name: "Workbench tabs" });
const stripTab = (name) => (page) => strip(page).getByRole("tab", { name, exact: true });
const groupTabs = (page) => page.getByRole("tablist", { name: "Group tabs" });

const RAIL_ACTIONS = {
  "rail.collapse": railRow("Collapse workbench"),
  "rail.usage": railRow("$0.42"),
  "rail.changes": railRow(/^Changes/u),
  "rail.launch-editor": railRow("Editor"),
  "rail.launch-browser": railRow("Browser"),
  "rail.launch-terminal": railRow("Terminal"),
};

const repository = (rest) => ({ "git.watch": status(rest), "turns.watch": THREAD });

/** Shells and an agent's command, as the server lists them. */
const terminal = (id, title, rest = {}) => ({ id, folder: NYTE, title, columns: 80, rows: 24, pid: 4120, busy: false, started_at: Date.parse("2026-01-01T11:40:00Z"), ...rest });
const TERMINALS = {
  terminals: [
    terminal("term_1", "zsh"),
    terminal("term_2", "pnpm test connect", { command: "pnpm test connect", chat: "chat_retry", busy: true }),
  ],
};
const shellTab = tab("terminal_1", "terminal", { owner: "user" }, { terminal: "term_1" });
const jobTab = tab("terminal_2", "terminal", { owner: "job" }, { terminal: "term_2" });
const pageTab = (id, url) => tab(id, "browser", { url });

const files = [changesTab(), fileTab("connect/socket.ts")];
const tabsWithShell = { tabs: [...files, shellTab], watch: { "terminals.watch": TERMINALS }, call: { "terminals.start": {} } };
const splitGroups = { root: split("column", stack(["changes_1"]), stack(["editor", "terminal_1"])) };
const twoGroups = { ...tabsWithShell, layout: splitGroups };

const otherChat = transcript(CHATS[3], [turn("cold", 181, "Where does cold start spend its time?", "Most of it loads fonts. The window paints 90 ms after they arrive.")]);
const sideBySide = {
  "desks.watch": { desks: [{ ...desk(chatPane("chat_retry"), chatPane("chat_cold")).desks[0], benches: bench([changesTab()]).desks[0].benches }] },
  "turns.watch": [{ when: { chat: "chat_retry" }, value: THREAD }, { when: { chat: "chat_cold" }, value: otherChat }],
};

/** Presses a tab and carries it to a point, without letting go. */
const carry = async (page, name, to) => {
  const box = await stripTab(name)(page).boundingBox();
  await page.mouse.move(box.x + 20, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 30, box.y + box.height / 2, { steps: 3 });
  await page.mouse.move(to.x, to.y, { steps: 6 });
};

export default [
  { ...withBench(), name: "rail", surface: RAIL, doc: "Pressing the cost row does nothing.", actions: RAIL_ACTIONS },
  {
    ...withBench({ steps: async (page) => {
      await railRow("$0.42")(page).hover();
      await page.getByText("Estimated at API prices").waitFor();
    } }),
    name: "rail-usage-tooltip",
    surface: RAIL,
    actions: { "rail.usage": railRow("$0.42") },
  },
  {
    ...withBench({ watch: { "turns.watch": { ...THREAD, chat: { ...THREAD.chat, context: 171_000 } } } }),
    name: "rail-context-warning",
    surface: RAIL,
    doc: "The warning tint starts at 80%.",
    actions: {},
  },
  {
    ...withBench({ watch: { ...repository({ files: [] }), "turns.watch": { ...THREAD, chat: { ...THREAD.chat, context: undefined } } }, call: { "usage.list": { entries: [], chats: [] } } }),
    name: "rail-no-usage-no-changes",
    surface: RAIL,
    actions: { "rail.changes": railRow("No changes") },
  },
  {
    ...withBench({ watch: repository({ repository: { root: NYTE, head: BRANCH.head } }) }),
    name: "rail-detached",
    surface: RAIL,
    actions: {},
  },
  {
    ...withBench({ watch: repository({ repository: { root: NYTE, branch: "main" } }), call: { "git.changes": undefined } }),
    name: "rail-unborn-uncounted",
    surface: RAIL,
    doc: "A branch with no commits. The changes row counts files until line counts arrive.",
    actions: { "rail.changes": railRow("5 changed files") },
  },
  {
    ...withBench({ watch: repository({ repository: undefined, files: [] }) }),
    name: "rail-no-repository",
    surface: RAIL,
    actions: { "rail.launch-changes": railRow("Changes") },
  },
  {
    ...withBench({
      steps: async (page) => {
        await page.locator("nav").getByText("nyte", { exact: true }).hover();
        await button("New Chat in nyte")(page).click();
      },
    }),
    name: "rail-new-chat",
    surface: RAIL,
    doc: "No chat yet, so the usage rows are absent.",
    actions: { "rail.collapse": railRow("Collapse workbench") },
  },
  {
    ...withBench({ steps: (page) => button("Collapse workbench")(page).click() }),
    name: "rail-compact",
    surface: COMPACT,
    doc: "Kept for each folder until the window reloads.",
    actions: {
      "rail-compact.expand": button("Expand workbench"),
      "rail-compact.editor": button("Open Editor"),
      "rail-compact.changes": button("Open Changes"),
      "rail-compact.browser": button("Open Browser"),
      "rail-compact.terminal": button("Open Terminal"),
    },
  },
  {
    ...withBench({ width: 820 }),
    name: "rail-compact-narrow",
    surface: COMPACT,
    doc: "The window is too narrow for the full rail, so Expand has no visible effect.",
    actions: { "rail-compact.expand": button("Expand workbench") },
  },
  {
    ...withBench({ tabs: files }),
    name: "workbench-panel",
    surface: PANEL,
    actions: {
      "workbench.toggle": button("Close workbench panel"),
      "workbench.toggle-key": null,
      "workbench.maximize": button("Maximize workbench"),
      "workbench.close": button("Close workbench"),
      "workbench.resize": (page) => page.getByRole("separator", { name: "Resize workbench", exact: true }),
      "workbench.resize-keys": null,
      "workbench.resize-reset": null,
      "workbench.toggle-terminal-key": null,
      "workbench.new-terminal-key": null,
    },
  },
  {
    ...withBench({ steps: openWorkbench }),
    name: "workbench-panel-empty",
    surface: PANEL,
    actions: {
      "workbench.launch-editor": (page) => panel(page).getByRole("button", { name: "Editor", exact: true }),
      "workbench.launch-changes": (page) => panel(page).getByRole("button", { name: "Changes", exact: true }),
      "workbench.launch-browser": (page) => panel(page).getByRole("button", { name: "Browser", exact: true }),
      "workbench.launch-terminal": (page) => panel(page).getByRole("button", { name: "Terminal", exact: true }),
    },
  },
  {
    ...withBench({ tabs: files, steps: (page) => button("Maximize workbench")(page).click() }),
    name: "workbench-panel-maximized",
    surface: PANEL,
    actions: { "workbench.maximize": button("Restore workbench") },
  },
  {
    ...withBench({ tabs: files, width: 820 }),
    name: "workbench-panel-narrow",
    surface: PANEL,
    doc: "Covers the chat, because both do not fit.",
    actions: {},
  },
  {
    ...withBench({ tabs: [changesTab()], watch: sideBySide, width: 1600 }),
    name: "workbench-panel-card",
    surface: PANEL,
    doc: "Beside split chats, the panel is a card of its own.",
    actions: {},
  },
  {
    ...withBench({ tabs: [tab("later_1", "whiteboard", { page: 1 }), changesTab()] }),
    name: "workbench-panel-unsupported-tab",
    surface: PANEL,
    actions: {},
  },
  {
    ...withBench({ ...tabsWithShell, steps: (page) => stripTab("Changes")(page).hover() }),
    name: "tab-strip",
    surface: STRIP,
    doc: "Close shows over the label on hover.",
    actions: {
      "tab-strip.select": stripTab("Editor"),
      "tab-strip.close": button("Close Changes tab"),
      "tab-strip.close-middle": null,
      "tab-strip.close-key": null,
      "tab-strip.move-key": null,
      "tab-strip.reorder": null,
      "tab-strip.drag-out": null,
      "tab-strip.menu": null,
      "tab-strip.new": button("New workbench tab"),
    },
  },
  {
    ...withBench({ ...tabsWithShell, steps: (page) => button("Maximize workbench")(page).click() }),
    name: "tab-strip-covering-chat",
    surface: STRIP,
    actions: { "tab-strip.chat": (page) => panel(page).getByRole("button", { name: "Chat", exact: true }) },
  },
  {
    ...withBench({
      tabs: [...files, tab("side_1", "side"), tab("canvas_1", "canvas", { canvas: "canvas_1", version: 2 }, { chat: "chat_retry" }), pageTab("browser_1", "https://vite.dev/guide"), shellTab, jobTab],
      watch: { "terminals.watch": TERMINALS },
    }),
    name: "tab-strip-overflow",
    surface: STRIP,
    doc: "The strip scrolls sideways.",
    actions: { "tab-strip.select-other": stripTab("Side Chat") },
  },
  {
    ...withBench({ tabs: [jobTab, ...files], watch: { "terminals.watch": TERMINALS }, steps: (page) => stripTab("Changes")(page).click() }),
    name: "tab-strip-agent-tab",
    surface: STRIP,
    doc: "A command an agent runs is purple. A mark follows its label while it runs.",
    actions: {},
  },
  {
    ...withBench({
      ...tabsWithShell,
      steps: async (page) => {
        await strip(page).getByRole("tab").last().click({ button: "right" });
        await item("Rename Tab…")(page).click();
      },
    }),
    name: "tab-strip-renaming",
    surface: STRIP,
    actions: { "tab-strip.rename-field": (page) => page.getByRole("textbox", { name: /^Rename/u }) },
  },
  {
    ...withBench({
      ...tabsWithShell,
      steps: async (page) => {
        const last = await strip(page).getByRole("tab").last().boundingBox();
        await carry(page, "Changes", { x: last.x - 10, y: last.y + last.height / 2 });
      },
    }),
    name: "tab-strip-dragging",
    surface: STRIP,
    doc: "Tabs slide to make room.",
    actions: {},
  },
  {
    ...withBench({
      ...tabsWithShell,
      steps: async (page) => {
        const body = await page.locator("[data-nyte-workbench-body]").boundingBox();
        await carry(page, "Editor", { x: body.x + body.width / 2, y: body.y + body.height - 60 });
      },
    }),
    name: "tab-strip-drop-preview",
    surface: STRIP,
    actions: {},
  },
  {
    ...withBench({ ...twoGroups, layout: { root: split("column", stack(["changes_1"]), { node: stack(["editor", "terminal_1"]), collapsed: true }) } }),
    name: "tab-strip-folded-groups",
    surface: STRIP,
    actions: { "tab-strip.more": button("More tabs") },
  },
  {
    ...withBench({ tabs: files, steps: (page) => button("New workbench tab")(page).click() }),
    name: "new-tab-menu",
    surface: NEW_TAB,
    actions: {
      "new-tab-menu.editor": item("Editor"),
      "new-tab-menu.changes": item("Changes"),
      "new-tab-menu.browser": item("Browser"),
      "new-tab-menu.terminal": item("Terminal"),
    },
  },
  {
    ...withBench({ ...tabsWithShell, steps: (page) => strip(page).getByRole("tab").last().click({ button: "right" }) }),
    name: "tab-menu",
    surface: TAB_MENU,
    doc: "A terminal, last in the strip, so Close to the Right is off.",
    actions: {
      "tab-menu.new-kind": item("New Terminal"),
      "tab-menu.rename": item("Rename Tab…"),
      "tab-menu.split-right": item("Split Right"),
      "tab-menu.split-down": item("Split Down"),
      "tab-menu.close": item("Close Tab"),
      "tab-menu.close-others": item("Close Others"),
      "tab-menu.close-right": item("Close to the Right"),
    },
  },
  {
    ...withBench({ tabs: [changesTab()], steps: (page) => stripTab("Changes")(page).click({ button: "right" }) }),
    name: "tab-menu-only-tab",
    surface: TAB_MENU,
    actions: {},
  },
  {
    ...withBench({ ...twoGroups, steps: (page) => groupTabs(page).getByRole("tab").first().click({ button: "right" }) }),
    name: "tab-menu-outside-main",
    surface: TAB_MENU,
    actions: { "tab-menu.move-main": item("Move to Main Group") },
  },
  {
    ...withBench({ ...twoGroups, steps: (page) => groupTabs(page).getByRole("tab").first().hover() }),
    name: "workbench-group",
    surface: GROUP,
    doc: "Every group but the first has this header. Its buttons show on hover.",
    actions: {
      "group.select": (page) => groupTabs(page).getByRole("tab").first(),
      "group.tab-menu": null,
      "group.maximize": button("Maximize Group"),
      "group.collapse": button("Collapse Group"),
      "group.close": button("Close Group"),
      "group.resize": (page) => page.getByRole("separator", { name: "Resize workbench groups" }),
      "group.resize-keys": null,
      "group.resize-reset": null,
      "group.focus-next": null,
      "group.restore-key": null,
    },
  },
  {
    ...withBench({ ...twoGroups, steps: (page) => button("Maximize Group")(page).click() }),
    name: "workbench-group-maximized",
    surface: GROUP,
    actions: { "group.maximize": button("Restore Group") },
  },
  {
    ...withBench({ ...twoGroups, steps: (page) => groupTabs(page).getByRole("tab").first().click() }),
    name: "workbench-group-focused",
    surface: GROUP,
    actions: {},
  },
  {
    ...withBench({ ...twoGroups, layout: { root: split("row", stack(["editor"]), stack(["changes_1"])) }, tabs: files, width: 1600 }),
    name: "workbench-group-beside",
    surface: GROUP,
    actions: {},
  },
  {
    ...withBench({
      ...twoGroups,
      layout: { root: split("column", stack(["changes_1"]), { node: stack(["editor", "terminal_1"]), collapsed: true }) },
      steps: (page) => button("More tabs")(page).click(),
    }),
    name: "more-tabs-menu",
    surface: MORE,
    actions: { "more-tabs.show-group": item(/^Show/u) },
  },
];
