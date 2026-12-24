// What the scenes of the editor's sidebar share.

import { EDITS, editorTab, fileTab, withBench } from "./workbench.mjs";

export const area = (name) => `desktop-workbench/${name}`;
export const EXPLORER = area("Explorer sidebar");
export const ROW_MENU = area("Explorer row menu");
export const OUTLINE = area("File outline");
export const SEARCH = area("Workspace search");
export const PALETTE = area("Go to file palette");

export const panel = (page) => page.locator("[data-editor-panel]");
export const button = (name) => (page) => panel(page).getByRole("button", { name, exact: typeof name === "string" });
export const item = (name) => (page) => page.getByRole("menuitem", { name, exact: true });
export const field = (name) => (page) => panel(page).getByRole("textbox", { name, exact: true });
export const row = (name) => (page) => panel(page).getByRole("treeitem", { name });
export const click = (find) => (page) => find(page).click();

export const SOCKET = "connect/socket.ts";
/** The Editor over the whole window, so its sidebar has room, then some steps. */
export const wide = (steps, { tabs = [fileTab(SOCKET)], ...rest } = {}) =>
  withBench({ tabs, ...rest, steps: async (page) => { await page.getByRole("button", { name: "Maximize workbench" }).click(); await steps(page); } });
export const explorer = (steps, rest) =>
  wide(async (page) => {
    await button("Editor Sidebar")(page).click();
    await page.waitForTimeout(200);
    await steps?.(page);
  }, rest);
export const filter = (words) => (page) => field("Filter files")(page).fill(words);
export const rowMenu = (name) => (page) => row(name)(page).click({ button: "right" });
export const choose = (name, label) => async (page) => {
  await rowMenu(name)(page);
  await item(label)(page).click();
  await page.waitForTimeout(300);
};
export const type = (words) => async (page) => {
  await page.keyboard.press("Meta+a");
  await page.keyboard.type(words);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(300);
};
export const both = (one, two) => async (page) => { await one(page); await two(page); };

export const search = (words, { then, ...rest } = {}) =>
  wide(async (page) => {
    await button("Search Files")(page).click();
    if (words !== "") await field("Search workspace")(page).fill(words);
    await then?.(page);
    await page.waitForTimeout(500);
  }, rest);
export const narrow = async (page) => {
  await button("Search filters")(page).click();
  await field("Files to include")(page).fill("connect/**; docs/**");
  await field("Files to exclude")(page).fill("**/*.test.*");
};
/** The lines of a file that hold some words, as the server finds them. */
export const matches = (path, text, words) => ({
  path,
  matches: text.split("\n").flatMap((line, index) => (line.includes(words) ? [{ line: index + 1, column: line.indexOf(words) + 1, length: words.length, text: line }] : [])),
});
export const FOUND = [
  matches("connect/backoff.test.ts", EDITS["connect/backoff.test.ts"].new, "backoff"),
  matches("connect/socket.ts", EDITS[SOCKET].new, "backoff"),
  matches("docs/reconnect.md", EDITS["docs/reconnect.md"].new, "backoff"),
];

/** The palette over the editor, opened from the file's text. */
export const palette = (key, words, { tabs = [fileTab(SOCKET)], ...rest } = {}) =>
  withBench({ tabs, ...rest, steps: async (page) => {
    if (tabs[0].kind === "file") await panel(page).getByRole("tab").first().click();
    else await panel(page).getByRole("combobox").click();
    await page.keyboard.press(key);
    await page.waitForTimeout(200);
    if (words !== undefined) await query(page).fill(words);
    await page.waitForTimeout(200);
  } });
export const query = (page) => page.getByRole("dialog").getByRole("combobox");
export const option = (name) => (page) => page.getByRole("dialog").getByRole("option", { name });
export const NONE = { tabs: [editorTab()] };

export const DENIED = { error: "permission denied" };
