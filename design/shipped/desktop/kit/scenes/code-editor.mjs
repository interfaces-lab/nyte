// The middle of the Nyte Code window: panes and tabs, a file, its breadcrumbs, reviewing edits, diffs, find, problems.
import { BACKOFF, BEFORE, button, caret, codeWindow, FILES, language, PATCH, refuse, SOCKET, TEXT } from "../samples/code.mjs";

const DOC = "docs/reconnect.md";
const entry = (page, path) => page.getByRole("treeitem").and(page.locator(`[data-item-path="${path}"]`));
const tab = (label) => (page) => page.getByRole("tab", { name: label, exact: true });
const surface = (prefix, name) => (state, rest) => codeWindow({ name: `${prefix}${state}`, surface: `desktop-workbench/${name}`, actions: {}, ...rest });
const byPath = (path, value) => [{ when: { path }, value }, ...Object.keys(TEXT).filter((one) => one !== path).map((one) => ({ when: { path: one }, value: { version: 1, text: TEXT[one], disk: "present" } }))];
const opened = (path, rest) => ({ watch: { "documents.open": byPath(path, { version: 1, text: TEXT[path], disk: "present", ...rest }) } });

const pane = surface("code-pane", "Editor pane");
const splitRight = button("Split Right");
const diff = { kind: "diff", path: SOCKET, style: "unified" };
const patches = { call: { "git.patches": { patches: [{ path: SOCKET, status: "modified", id: "patch_socket", added: 7, removed: 4, patch: PATCH }] } } };

const problem = (line, from, to, severity, message, code) => ({ range: { start: { line: line - 1, character: from }, end: { line: line - 1, character: to } }, severity, message, source: "ts", code });
const PROBLEMS = [problem(28, 4, 29, 1, "Type 'string' is not assignable to type 'number'.", 2322), problem(23, 12, 16, 2, "'most' is declared but its value is never read.", 6133)];
const diagnostics = (list) => ({ watch: { "language.diagnostics": { diagnostics: list } } });

const document = surface("code-document", "Code document");
const crumbs = surface("code-breadcrumbs", "Code breadcrumbs");

const reviewed = (path, rest = {}) => ({ path, base: BEFORE[path], created: false, chats: ["chat_retry"], version: 3, ...rest });
const reviewing = (files) => ({ watch: { "review.watch": { files } }, call: { "documents.save": { cursor: "2", version: "saved" } } });
const review = (state, { files = [reviewed(DOC), reviewed(SOCKET)], ...rest } = {}) =>
  surface("code-review", "Review edits")(state, { tab: SOCKET, server: reviewing(files), ...rest });
const bar = (page) => page.getByRole("toolbar", { name: "Review edits in this file" });
const hunk = (page) => page.getByRole("toolbar", { name: "Review this edit" });

const changedFile = surface("code-diff", "Diff document");
const find = (state, { words = "retry", replace = false, then, ...rest } = {}) =>
  surface("code-find", "Code find bar")(state, {
    tab: SOCKET,
    steps: async (page) => {
      await caret(page, 4, "export");
      await page.keyboard.press(replace ? "Meta+Alt+KeyF" : "Meta+KeyF");
      if (words !== "") await page.getByRole("textbox", { name: "Find in file" }).fill(words);
      await then?.(page);
      await page.waitForTimeout(200);
    },
    ...rest,
  });
const problems = (state, list, { then, ...rest } = {}) =>
  surface("code-problems", "Problems panel")(state, {
    server: diagnostics(list),
    steps: async (page) => {
      await page.getByTitle(/^Problems: /u).click();
      await then?.(page);
    },
    ...rest,
  });

export default [
  pane("", {
    steps: async (page) => {
      await entry(page, SOCKET).dblclick();
      await tab(BACKOFF)(page).click();
    },
    actions: {
      "pane.select-tab": tab(BACKOFF),
      "pane.close-tab": button(`Close ${BACKOFF}`),
      "pane.view-diff": button("View Diff for backoff.ts"),
      "pane.split-right": splitRight,
      "pane.split-down": button("Split Down"),
      "pane.toggle-terminal": button("Show terminal"),
      "pane.toggle-chat": button("Show chat"),
      "pane.pin-tab": null,
      "pane.drag-tab": null,
      "pane.tear-off": null,
      "pane.save-key": null,
      "pane.focus-key": null,
    },
  }),
  pane("-empty", { tab: null, actions: { "pane.open-file": button("Open File") } }),
  pane("-preview-tab", { steps: (page) => entry(page, SOCKET).click(), doc: "A preview tab's name is italic. The next preview replaces it; a double-click or an edit keeps it." }),
  pane("-markdown", {
    tab: DOC,
    actions: {
      "pane.markdown-document": button("Document"),
      "pane.markdown-source": button("Source"),
      "pane.markdown-key": null,
    },
  }),
  pane("-diff-tab", {
    tab: diff,
    server: patches,
    actions: { "pane.diff-unified": button("Unified"), "pane.diff-split": button("Split"), "pane.open-editable": button("Open Editable File") },
  }),
  pane("-diff-side-by-side", { tab: { ...diff, style: "split" }, server: patches }),
  pane("-split", {
    steps: async (page) => {
      await splitRight(page).click();
      await entry(page, SOCKET).dblclick();
    },
    actions: {
      "pane.maximize": button("Maximize Pane"),
      "pane.close": button("Close Pane"),
      "pane.resize": (page) => page.getByRole("separator", { name: "Resize editor panes" }),
    },
  }),
  pane("-maximized", {
    steps: async (page) => {
      await splitRight(page).click();
      await entry(page, SOCKET).dblclick();
      await button("Maximize Pane")(page).last().click();
    },
    actions: { "pane.maximize": button("Restore Pane") },
  }),
  pane("-limit", {
    doc: "Six panes is the most; Split Right and Split Down are disabled.",
    steps: async (page) => {
      for (const name of ["Split Right", "Split Right", "Split Down", "Split Down", "Split Down"]) await button(name)(page).last().click();
    },
  }),
  pane("-unsaved", {
    steps: async (page) => {
      await caret(page, 9, "export");
      await page.keyboard.press("Home");
      await page.keyboard.type("// ");
      await page.waitForTimeout(300);
    },
  }),
  pane("-has-errors", { server: diagnostics(PROBLEMS) }),
  pane("-deleted", { server: opened(BACKOFF, { disk: "absent" }) }),
  pane("-conflict", {
    server: opened(BACKOFF, { dirty: true, conflict: true }),
    actions: { "pane.conflict-keep": button("Keep Mine"), "pane.conflict-merge": button("Merge"), "pane.conflict-take": button("Take the File's") },
  }),
  pane("-dragging", {
    steps: async (page) => {
      await entry(page, SOCKET).dblclick();
      const from = await tab(SOCKET)(page).boundingBox();
      await page.mouse.move(from.x + 30, from.y + 10);
      await page.mouse.down();
      await page.mouse.move(from.x + 200, from.y + 200, { steps: 6 });
      await page.mouse.move(1180, 420, { steps: 8 });
      await page.waitForTimeout(200);
    },
  }),
  pane("-tab-error", {
    server: opened(BACKOFF, { text: 5 }),
    actions: { "pane.reload-tab": button("Reload Tab"), "pane.close-broken-tab": button("Close Tab") },
  }),

  document("", { steps: (page) => caret(page, 25, "delay"), actions: { "code-document.edit": (page) => page.locator('[role="tabpanel"] div[style*="overflow-anchor"]') } }),
  document("-loading", { server: { watch: { "documents.open": undefined } } }),
  document("-error", { needs: { fails: { "documents.open": "open src/connect/backoff.ts: permission denied" } }, actions: { "code-document.retry": button("Try Again") } }),
  document("-markdown", { tab: DOC, actions: { "code-document.markdown-link": (page) => page.getByRole("link", { name: "backoff.ts" }) } }),
  document("-markdown-source", { tab: DOC, steps: (page) => button("Source")(page).click() }),

  crumbs("", {
    steps: async (page) => {
      await caret(page, 25, "delay");
      await button("connect")(page).click();
    },
    actions: {
      "code-crumbs.folder": button("connect"),
      "code-crumbs.file": button("backoff.ts"),
      "code-crumbs.symbol": button("next"),
      "code-crumbs.pick-file": (page) => page.getByRole("menuitemradio", { name: "socket.ts" }),
    },
  }),
  crumbs("-file", { steps: (page) => button("backoff.ts")(page).click() }),
  crumbs("-symbols", {
    steps: async (page) => {
      await caret(page, 25, "delay");
      await button("next")(page).click();
    },
    actions: { "code-crumbs.pick-symbol": (page) => page.getByRole("menuitem", { name: /^reset/ }) },
  }),
  crumbs("-empty-folder", { server: { watch: { "files.watch": { cursor: "1", root: "/", files: FILES.filter((path) => !path.startsWith("src/connect/")) } }, call: { "files.list": undefined } }, steps: (page) => button("connect")(page).click() }),
  crumbs("-no-siblings", { server: { watch: { "files.watch": { cursor: "1", root: "/", files: FILES.filter((path) => !path.startsWith("src/connect/")) } }, call: { "files.list": undefined } }, steps: (page) => button("backoff.ts")(page).click() }),

  review("", {
    steps: async (page) => {
      await caret(page, 13, "retry");
      await page.waitForTimeout(200);
    },
    actions: {
      "review.previous": button("Previous Edit"),
      "review.next": button("Next Edit"),
      "review.undo-file": button("Undo File"),
      "review.keep-file": button("Keep File"),
      "review.comment": (page) => hunk(page).getByRole("button", { name: "Comment" }),
      "review.undo": (page) => hunk(page).getByRole("button", { name: "Undo" }),
      "review.keep": (page) => hunk(page).getByRole("button", { name: "Keep" }),
    },
  }),
  review("-one-edit", { files: [{ ...reviewed(SOCKET), base: TEXT[SOCKET].replace("    this.retry.reset();\n    this.open();", "    this.open();") }] }),
  review("-done", { files: [{ ...reviewed(SOCKET), base: TEXT[SOCKET] }] }),
  review("-too-large", { files: [reviewed(SOCKET, { base: undefined, too_large: true })] }),
  review("-busy", {
    server: { ...reviewing([reviewed(DOC), reviewed(SOCKET)]), call: { "documents.save": undefined, "review.keep": undefined } },
    steps: (page) => bar(page).getByRole("button", { name: "Keep File" }).click(),
  }),
  review("-conflict", {
    steps: async (page) => {
      await refuse(page, { "review.keep": ["conflict", "The file changed"] });
      await bar(page).getByRole("button", { name: "Keep File" }).click();
      await page.waitForTimeout(400);
    },
  }),
  review("-failed", {
    server: { ...reviewing([reviewed(DOC), reviewed(SOCKET)]), call: { "review.keep": { error: "The disk is full." } } },
    steps: async (page) => {
      await bar(page).getByRole("button", { name: "Keep File" }).click();
      await page.waitForTimeout(400);
    },
  }),

  changedFile("", { tab: diff, server: patches }),
  changedFile("-loading", { tab: diff }),
  changedFile("-empty", { tab: diff, server: { call: { "git.patches": { patches: [] } } }, actions: { "diff-document.open-file": (page) => page.getByRole("tabpanel").getByRole("button", { name: "Open File" }) } }),
  changedFile("-binary", { tab: { kind: "diff", path: "docs/backoff.png", style: "unified" }, server: { call: { "git.patches": { patches: [{ path: "docs/backoff.png", status: "modified", id: "patch_png", added: 0, removed: 0, binary: true }] } } } }),
  changedFile("-error", { tab: diff, server: { call: { "git.patches": { error: "fatal: unable to read tree 8f2c41d" } } }, actions: { "diff-document.retry": button("Try Again") } }),

  find("", {
    replace: true,
    then: (page) => page.getByRole("textbox", { name: "Replace", exact: true }).fill("backoff"),
    actions: {
      "code-find.toggle-replace": button("Toggle replace"),
      "code-find.query": (page) => page.getByRole("textbox", { name: "Find in file" }),
      "code-find.case": button("Match case"),
      "code-find.word": button("Match whole word"),
      "code-find.regex": button("Use regular expression"),
      "code-find.previous": button("Previous match"),
      "code-find.next": button("Next match"),
      "code-find.close": button("Close find"),
      "code-find.replace-text": (page) => page.getByRole("textbox", { name: "Replace", exact: true }),
      "code-find.replace-one": button("Replace"),
      "code-find.replace-all": button("Replace All"),
    },
  }),
  find("-only"),
  find("-empty", { words: "" }),
  find("-no-results", { words: "exponential", replace: true }),
  find("-invalid-pattern", { words: "retry(", then: (page) => button("Use regular expression")(page).click() }),

  problems("", PROBLEMS, {
    actions: {
      "problems.all": button("All 2"),
      "problems.errors": button("Errors 1"),
      "problems.warnings": button("Warnings 1"),
      "problems.hide": button("Hide Problems"),
      "problems.go": button(`error: Type 'string' is not assignable to type 'number'., ${BACKOFF}:28:5`),
    },
  }),
  problems("-empty", []),
  problems("-no-errors", PROBLEMS.slice(1), { then: (page) => page.getByRole("button", { name: /^Errors/ }).click() }),
  problems("-no-warnings", PROBLEMS.slice(0, 1), { then: (page) => page.getByRole("button", { name: /^Warnings/ }).click() }),
];
