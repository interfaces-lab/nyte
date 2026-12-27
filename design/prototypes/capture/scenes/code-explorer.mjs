// The Nyte Code sidebar's Files view: the tree, its menu, the name bar, deleting, and the outline under it.
import { BACKOFF, button, caret, codeWindow, item, language, refuse } from "../samples/code.mjs";

const explorer = (name, rest) => codeWindow({ name: `code-explorer${name}`, surface: "desktop-workbench/Code explorer", actions: {}, ...rest });
const menu = (name, path, rest) =>
  codeWindow({ name: `code-explorer-menu${name}`, surface: "desktop-workbench/Explorer actions menu", steps: (page) => open(page, path), actions: {}, ...rest });
const bar = (name, rest) => codeWindow({ name: `code-name-bar${name}`, surface: "desktop-workbench/Explorer name bar", actions: {}, ...rest });
const remove = (name, path, rest) =>
  codeWindow({
    name: `code-delete-entry${name}`,
    surface: "desktop-workbench/Delete entry dialog",
    steps: async (page) => {
      await open(page, path);
      await item("Delete…")(page).click();
    },
    actions: {},
    ...rest,
  });
const outline = (name, rest) => codeWindow({ name: `code-outline${name}`, surface: "desktop-workbench/Code outline", actions: {}, ...rest });

const entry = (path) => (page) => page.getByRole("treeitem").and(page.locator(`[data-item-path="${path}"]`));
const open = async (page, path) => {
  if (path !== undefined) return entry(path)(page).click({ button: "right" });
  const box = await entry("tsconfig.json")(page).boundingBox();
  await page.mouse.click(box.x + 80, box.y + 40, { button: "right" });
};
const move = async (page) => {
  await entry("src/connect/clock.ts")(page).dragTo(entry("src/server/")(page));
  await page.waitForTimeout(500);
};
const create = async (page) => {
  await open(page, "src/connect/");
  await item("New File…", false)(page).click();
};
const dialog = (page) => page.getByRole("alertdialog");
const field = (name) => (page) => page.getByRole("textbox", { name, exact: true });

export default [
  explorer("", {
    doc: "Colors follow git: added, modified, untracked. Drag an entry onto a folder to move it.",
    actions: {
      "code-explorer.open": entry(BACKOFF),
      "code-explorer.toggle-folder": entry("src/server/"),
      "code-explorer.open-split": null,
      "code-explorer.open-pinned": null,
      "code-explorer.move": null,
      "code-explorer.rename-key": null,
      "code-explorer.menu": null,
    },
  }),
  explorer("-loading", { server: { watch: { "files.watch": undefined }, call: { "files.list": undefined } } }),
  explorer("-error", { server: { call: { "files.list": undefined } }, needs: { fails: { "files.watch": "open /Users/sam/Developer/nyte: operation not permitted" } } }),
  explorer("-move-failed", {
    server: { call: { "language.move": { error: "src/server/clock.ts already exists" } } },
    steps: move,
  }),
  explorer("-move-warning", {
    steps: async (page) => {
      await refuse(page, { "language.move": ["conflict", "The file moved, but src/connect/socket.ts wasn't all updated"] });
      await move(page);
    },
  }),

  menu("", BACKOFF, {
    actions: {
      "explorer-menu.split": item("Open in Split Right", false),
      "explorer-menu.new-file": item("New File…", false),
      "explorer-menu.new-folder": item("New Folder…", false),
      "explorer-menu.rename": item("Rename…", false),
      "explorer-menu.copy-relative": item("Copy Relative Path", false),
      "explorer-menu.copy-full": item("Copy Full Path", false),
      "explorer-menu.delete": item("Delete…", false),
    },
  }),
  menu("-folder", "src/server/"),
  menu("-empty-space", undefined, { actions: { "explorer-menu.collapse": item("Collapse Folders", false) } }),
  menu("-confirm-off", BACKOFF, { storage: { "nyte.desktop.confirm.delete-file.v1": false }, doc: "After “Don't ask again”, Delete acts at once." }),

  bar("", {
    steps: async (page) => {
      await create(page);
      await field("New file path")(page).fill("jitter.ts");
    },
    actions: { "name-bar.name": field("New file path"), "name-bar.confirm": button("Confirm New File"), "name-bar.cancel": button("Cancel") },
  }),
  bar("-new-file", { steps: create }),
  bar("-new-folder", { steps: (page) => button("New Folder")(page).click(), actions: { "name-bar.name": field("New folder path"), "name-bar.confirm": button("Confirm New Folder") } }),
  bar("-rename", {
    steps: async (page) => {
      await open(page, BACKOFF);
      await item("Rename…", false)(page).click();
    },
    actions: { "name-bar.name": field("New name"), "name-bar.confirm": button("Confirm Rename") },
  }),
  bar("-busy", {
    steps: async (page) => {
      await create(page);
      await field("New file path")(page).fill("jitter.ts");
      await page.keyboard.press("Enter");
    },
  }),
  bar("-error", {
    steps: async (page) => {
      await create(page);
      await page.keyboard.press("Enter");
    },
  }),

  remove("", BACKOFF, {
    actions: {
      "delete-entry.dont-ask": (page) => page.getByRole("checkbox", { name: "Don't ask again" }),
      "delete-entry.cancel": (page) => dialog(page).getByRole("button", { name: "Cancel" }),
      "delete-entry.confirm": (page) => dialog(page).getByRole("button", { name: "Delete", exact: true }),
    },
  }),
  remove("-folder", "src/server/"),
  remove("-failed", BACKOFF, {
    doc: "The dialog has already closed when a delete fails.",
    server: { call: { "files.remove": { error: "The Trash isn't available on this volume." } } },
    steps: async (page) => {
      await open(page, BACKOFF);
      await item("Delete…")(page).click();
      await dialog(page).getByRole("button", { name: "Delete", exact: true }).click();
      await page.waitForTimeout(500);
    },
  }),

  outline("", {
    steps: (page) => caret(page, 25, "delay"),
    actions: {
      "code-outline.toggle": button("Outline"),
      "code-outline.filter": (page) => page.getByLabel("Filter symbols"),
      "code-outline.symbol": button("BackoffOptions, interface, line 3"),
    },
  }),
  outline("-closed", { steps: (page) => button("Outline")(page).click() }),
  outline("-no-file", { tab: null }),
  outline("-empty", { server: { call: { "language.request": language({ "textDocument/documentSymbol": [] }) } } }),
  outline("-filtered", { steps: (page) => page.getByLabel("Filter symbols").fill("op") }),
];
