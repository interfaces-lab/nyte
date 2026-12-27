// What the Editor scenes share: files to open, and ways to find and reach each control.

import { COMMITS, DOCUMENTS, EDITS, fileTab, withBench } from "./workbench.mjs";

export const area = (name) => `desktop-workbench/${name}`;
export const EDITOR = area("Editor tab");
export const CODE = area("Code editor");
export const EMPTY = area("Editor empty state");
export const OPEN_FILES = area("Open files menu");
export const OPTIONS = area("File options menu");
export const CRUMBS = area("File breadcrumbs");
export const FIND = area("Find in file");
export const PROBLEMS = area("File problems menu");
export const BANNER = area("Language server banner");
export const DISCARD = area("Discard changes dialog");

export const panel = (page) => page.locator("[data-editor-panel]");
export const button = (name) => (page) => panel(page).getByRole("button", { name, exact: typeof name === "string" });
export const item = (name, role = "menuitem") => (page) => page.getByRole(role, { name, exact: typeof name === "string" });
export const field = (name) => (page) => panel(page).getByRole("textbox", { name, exact: true });
export const file = (name) => (page) => panel(page).getByRole("tab", { name });
export const confirm = (name) => (page) => page.getByRole("alertdialog").getByRole("button", { name, exact: true });
export const click = (find) => (page) => find(page).click();
/** Puts the caret in the text, after these words. */
export const caret = async (page, words) => {
  await panel(page).getByRole("tabpanel").getByText(words, { exact: false }).first().click();
  await page.waitForTimeout(100);
};
export const press = (key) => async (page) => {
  await caret(page, "listenerSet");
  await page.keyboard.press(key);
  await page.waitForTimeout(200);
};

export const SOCKET = "connect/socket.ts";
export const GUIDE = "docs/reconnect.md";
export const PAGE = "docs/status-page.html";
export const HOSTS = "/etc/hosts";
export const page = (path, text, rest = {}) => ({ when: { path }, value: { version: 1, text, disk: "v1", ...rest } });
export const documents = (...first) => ({ "documents.open": [...first, ...DOCUMENTS] });
export const edited = (rest = {}) => documents(page(SOCKET, EDITS[SOCKET].new, { dirty: true, ...rest }));
export const editor = (paths, rest = {}) => withBench({ tabs: paths.map((path) => (typeof path === "string" ? fileTab(path) : path)), ...rest });
export const socket = (rest = {}) => editor([SOCKET], rest);
export const maximize = (page) => page.getByRole("button", { name: "Maximize workbench" }).click();

export const diagnostic = (line, start, end, severity, message, code) => ({
  range: { start: { line: line - 1, character: start }, end: { line: line - 1, character: end } },
  severity,
  message,
  source: "ts",
  code,
});
export const FOUND = {
  "language.diagnostics": {
    diagnostics: [
      diagnostic(27, 11, 20, 1, "Property 'onMessage' does not exist on type 'Socket'.", 2339),
      diagnostic(16, 6, 11, 2, "Clear 'timer' when the socket closes.", 0),
    ],
  },
};

export const BLAME = { "nyte.desktop.editor.v1": { gitBlame: true } };
export const blame = { "git.blame": { ranges: [{ start: 1, count: 1 }, { start: 2, count: 60, commit: COMMITS[1].id }], commits: COMMITS } };

export const EDITOR_KEYS = {
  "editor.back-keys": null,
  "editor.back-mouse": null,
  "editor.pin-file": null,
  "editor.close-file-middle": null,
  "editor.close-file-key": null,
  "editor.drag-file": null,
  "editor.save-key": null,
  "editor.search-key": null,
  "editor.palette-key": null,
  "editor.symbol-key": null,
  "editor.line-key": null,
};

export const find = (query, key = "Meta+f") => async (page) => {
  await press(key)(page);
  await field("Find in file")(page).fill(query);
  await page.waitForTimeout(300);
};
export const openCrumb = (page) => page.getByRole("button", { name: "connect", exact: true }).click();
export const DEEP = "packages/connect/src/transport/retry/backoff.ts";
export const HTML = `<!doctype html>
<html lang="en">
  <head>
    <title>Nyte status</title>
    <link rel="stylesheet" href="status.css" />
  </head>
  <body>
    <h1>Reconnects</h1>
    <p>Every server is reachable.</p>
  </body>
</html>
`;
