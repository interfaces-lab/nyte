// The Nyte Code command menu, in each of its modes. The commands are long, so scenes scroll to the rows they claim.
import { BACKOFF, BEFORE, button, codeWindow, language, place, SOCKET } from "../samples/code.mjs";

const option = (name) => (page) => page.getByRole("option", { name, exact: false }).filter({ hasText: name });
const reviewing = { watch: { "review.watch": { files: [{ path: SOCKET, base: BEFORE[SOCKET], created: false, chats: ["chat_retry"], version: 3 }] } } };
const menu = (state, { keys = "Meta+KeyK", words = "", scroll, split = false, ...rest } = {}) =>
  codeWindow({
    name: `code-command${state}`,
    surface: "desktop-workbench/Command menu",
    actions: {},
    steps: async (page) => {
      if (split) await button("Split Right")(page).click();
      await page.keyboard.press(keys);
      if (words !== "") await page.getByRole("dialog").getByRole("combobox").pressSequentially(words);
      await page.waitForTimeout(300);
      if (scroll !== undefined) {
        const row = option(scroll)(page).first();
        await row.evaluate((element) => element.scrollIntoView({ block: "end" }));
        // The pointer leaves nothing highlighted but the first row.
        await page.waitForTimeout(150);
      }
    },
    ...rest,
  });
const commands = (state, scroll, actions, rest) => menu(state, { tab: SOCKET, server: reviewing, split: true, scroll, actions: Object.fromEntries(Object.entries(actions).map(([id, name]) => [id, option(name)])), ...rest });
const tab = (name) => (page) => page.getByRole("tab", { name, exact: true });

const found = [
  { name: "Backoff", kind: 5, containerName: "", location: place(BACKOFF, "Backoff {") },
  { name: "BackoffOptions", kind: 11, containerName: "", location: place(BACKOFF, "BackoffOptions") },
  { name: "backoff", kind: 12, containerName: "", location: place(BACKOFF, "backoff(") },
];
const symbols = (result) => ({ call: { "language.request": language({ "workspace/symbol": result }) } });

export default [
  menu("", {
    actions: {
      "command.query": (page) => page.getByRole("combobox", { name: "Run a command" }),
      "command.tab-commands": tab("Commands"),
      "command.tab-files": tab("Files"),
      "command.tab-symbols": tab("Symbols"),
      "command.tab-workspace": tab("Workspace Symbols"),
      "command.tab-line": tab("Go to Line"),
      "command.new-window": option("New Window"),
      "command.open-folder": option("Open Folder…"),
      "command.open-nyte": option("Switch to Nyte"),
      "command.new-file": option("New File…"),
      "command.new-folder": option("New Folder…"),
      "command.search": option("Search in Folder"),
      "command.files": option("Show Files"),
    },
  }),
  commands("-navigation", "Show Call Hierarchy", {
    "command.changes": "Show Changes",
    "command.outline": "Show Outline",
    "command.go-workspace-symbol": "Go to Symbol in Workspace…",
    "command.definition": "Go to Definition",
    "command.type-definition": "Go to Type Definition",
    "command.implementation": "Go to Implementations",
    "command.references": "Find All References",
    "command.call-hierarchy": "Show Call Hierarchy",
  }),
  commands("-editor", "Close Tab", {
    "command.save": "Save File",
    "command.find": "Find in File",
    "command.format": "Format Document",
    "command.rename-symbol": "Rename Symbol",
    "command.parameter-hints": "Trigger Parameter Hints",
    "command.quick-fix": "Quick Fix…",
    "command.view-diff": "View Diff",
    "command.close-tab": "Close Tab",
  }),
  commands("-review", "Keep All Edits", {
    "command.review-comment": "Comment on Selection",
    "command.review-keep": "Keep Edit",
    "command.review-undo": "Undo Edit",
    "command.review-next": "Next Edit to Review",
    "command.review-previous": "Previous Edit to Review",
    "command.review-keep-all": "Keep All Edits",
  }),
  commands("-layout", "Settings…", {}, {
    actions: Object.fromEntries(
      Object.entries({
        "command.close-pane": "Close Pane",
        "command.toggle-sidebar": "Hide Sidebar",
        "command.toggle-terminal": "Toggle Terminal",
        "command.toggle-chat": "Show Chat",
        "command.new-terminal": "New Terminal",
        "command.toggle-problems": "Toggle Problems",
        "command.settings": "Settings…",
      }).map(([id, name]) => [id, option(name)]),
    ),
  }),
  commands("-panes", "Zoom Pane", { "command.split-right": "Split Right", "command.split-down": "Split Down", "command.zoom-pane": "Zoom Pane" }),
  menu("-diff-tab", { tab: { kind: "diff", path: SOCKET, style: "unified" }, scroll: "Open Editable File", actions: { "command.open-editable": option("Open Editable File") } }),
  menu("-files", { keys: "Meta+KeyP", actions: { "command.file": option("socket.ts") } }),
  menu("-symbols", { keys: "Meta+Shift+KeyO", actions: { "command.symbol": option("DEFAULTS") } }),
  menu("-workspace", { keys: "Meta+KeyT", words: "backoff", server: symbols(found), actions: { "command.workspace-symbol": option("BackoffOptions") } }),
  menu("-line", { keys: "Control+KeyG", words: "25:11", actions: { "command.line": option("Go to line 25, column 11") } }),
  menu("-commands-empty", { words: "deploy" }),
  menu("-files-loading", { keys: "Meta+KeyP", server: { watch: { "files.watch": undefined }, call: { "files.list": undefined } } }),
  menu("-files-none", { keys: "Meta+KeyP", server: { watch: { "files.watch": { cursor: "1", root: "/", files: [] } }, call: { "files.list": undefined } } }),
  menu("-files-empty", { keys: "Meta+KeyP", words: "retry.go" }),
  menu("-symbols-none", { tab: "src/connect/clock.ts", keys: "Meta+Shift+KeyO" }),
  menu("-symbols-empty", { keys: "Meta+Shift+KeyO", words: "socket" }),
  menu("-workspace-idle", { keys: "Meta+KeyT" }),
  menu("-workspace-searching", { keys: "Meta+KeyT", words: "backoff" }),
  menu("-workspace-empty", { keys: "Meta+KeyT", words: "exponential", server: symbols([]) }),
  menu("-workspace-error", { keys: "Meta+KeyT", words: "backoff", server: { call: { "language.request": language({ "workspace/symbol": { error: "typescript-language-server exited with status 1" } }) } } }),
  menu("-workspace-no-source", { tab: null, keys: "Meta+KeyT", words: "backoff", server: { watch: { "files.watch": { cursor: "1", root: "/", files: ["README.md"] } }, call: { "files.list": undefined } } }),
  menu("-line-hint", { keys: "Control+KeyG" }),
];
