// The text editor in the Editor tab: its status line, find bar, problems, banner and discard dialog.
import { NYTE } from "../sample.mjs";
import { BANNER, BLAME, blame, button, caret, click, CODE, confirm, DISCARD, documents, edited, editor, field, file, FIND, find, FOUND, GUIDE, item, page, panel, press, PROBLEMS, SOCKET, socket } from "../samples/workbench-editor.mjs";

export default [
  {
    ...socket({ watch: FOUND, steps: (page) => caret(page, "wake") }),
    name: "code-editor",
    surface: CODE,
    actions: {
      "code-editor.edit": (page) => panel(page).locator("[contenteditable=true]"),
      "code-editor.problems": button(/^Problems/u),
      "code-editor.caret": button(/^Ln /u),
      "code-editor.find-key": null,
      "code-editor.replace-key": null,
    },
  },
  { ...socket({ watch: { "documents.open": undefined } }), name: "code-editor-loading", surface: CODE, actions: {} },
  {
    ...socket({ streams: { "documents.open": { fails: "open connect/socket.ts: permission denied" } } }),
    name: "code-editor-error",
    surface: CODE,
    actions: { "code-editor.retry": button("Retry") },
  },
  { ...socket({ watch: documents(page(SOCKET, "", { disk: "absent" })) }), name: "code-editor-missing", surface: CODE, actions: {} },
  { ...socket({ watch: edited(), steps: press("Meta+s") }), name: "code-editor-saving", surface: CODE, actions: {} },
  { ...socket({ call: { "documents.save": { cursor: "13", version: "v2" } }, steps: press("Meta+s") }), name: "code-editor-saved", surface: CODE, actions: {} },
  {
    ...socket({ watch: edited(), call: { "documents.save": { error: "write connect/socket.ts: no space left on device" } }, steps: press("Meta+s") }),
    name: "code-editor-save-error",
    surface: CODE,
    actions: { "code-editor.retry-save": button("Retry Save") },
  },
  { ...socket({ watch: edited({ conflict: true }) }), name: "code-editor-conflict", surface: CODE, actions: {} },
  {
    ...socket({ steps: async (page) => {
      await caret(page, "listeners.notify");
      for (const key of ["Home", "Shift+ArrowDown", "Shift+ArrowDown", "Shift+ArrowDown", "Shift+End"]) await page.keyboard.press(key);
      await page.waitForTimeout(150);
    } }),
    name: "code-editor-selection",
    surface: CODE,
    actions: { "code-editor.caret": button(/lines selected$/u) },
  },
  { ...socket({ storage: BLAME, call: blame, steps: (page) => caret(page, "listeners.notify") }), name: "code-editor-blame", surface: CODE, actions: {} },
  { ...socket({ storage: BLAME }), name: "code-editor-blame-loading", surface: CODE, actions: {} },
  { ...socket({ storage: BLAME, watch: edited(), call: blame }), name: "code-editor-blame-unsaved", surface: CODE, actions: {} },
  { ...socket({ storage: BLAME, call: blame }), name: "code-editor-blame-none", surface: CODE, actions: {} },
  { ...socket({ storage: BLAME, call: { "git.blame": { error: "fatal: no such path 'connect/socket.ts' in HEAD" } } }), name: "code-editor-blame-error", surface: CODE, actions: {} },
  {
    ...editor([GUIDE]),
    name: "code-editor-markdown-document",
    surface: CODE,
    doc: "The document is editable, so a link opens with Command click.",
    actions: { "code-editor.markdown-link": (page) => panel(page).getByRole("link", { name: "the connection guide" }) },
  },
  {
    ...socket({ steps: find("socket") }),
    name: "find-file",
    surface: FIND,
    actions: {
      "find.toggle-replace": button("Toggle replace"),
      "find.query": field("Find in file"),
      "find.case": button("Match case"),
      "find.word": button("Match whole word"),
      "find.regex": button("Use regular expression"),
      "find.previous": button("Previous match"),
      "find.next": button("Next match"),
      "find.close": button("Close find"),
    },
  },
  {
    ...socket({ steps: async (page) => { await find("socket", "Meta+Alt+f")(page); await field("Replace")(page).fill("connection"); } }),
    name: "find-file-replace",
    surface: FIND,
    actions: { "find.replace-text": field("Replace"), "find.replace-one": button("Replace"), "find.replace-all": button("Replace All") },
  },
  { ...socket({ steps: find("billing", "Meta+Alt+f") }), name: "find-file-no-results", surface: FIND, actions: {} },
  { ...socket({ steps: async (page) => { await find("dial(")(page); await button("Use regular expression")(page).click(); await page.waitForTimeout(300); } }), name: "find-file-invalid-pattern", surface: FIND, actions: {} },
  { ...socket({ watch: FOUND, steps: click(button(/^Problems/u)) }), name: "file-problems", surface: PROBLEMS, actions: { "file-problems.go": item(/onMessage/u) } },
  { ...socket({ steps: click(button(/^Problems/u)) }), name: "file-problems-empty", surface: PROBLEMS, actions: {} },
  {
    ...socket({ call: { "language.status": { servers: [{ name: "typescript-language-server", root: NYTE, state: "failed", message: "It exited with code 1." }] } } }),
    name: "language-bar",
    surface: BANNER,
    actions: { "language-bar.retry": button("Try Again"), "language-bar.dismiss": button("Dismiss") },
  },
  {
    ...socket({ call: { "language.status": { servers: [{ name: "typescript-language-server", root: NYTE, state: "missing", message: "typescript-language-server is not installed" }] } } }),
    name: "language-bar-missing",
    surface: BANNER,
    actions: {},
  },
  {
    ...socket({ watch: edited(), steps: async (page) => { await button("File options")(page).click(); await item("Discard Changes…")(page).click(); } }),
    name: "discard-dialog",
    surface: DISCARD,
    doc: "From the File options menu.",
    actions: { "discard-dialog.cancel": confirm("Cancel"), "discard-dialog.confirm-reload": confirm("Discard Changes") },
  },
  {
    ...socket({ watch: edited(), steps: async (page) => { await file("socket.ts")(page).hover(); await button("Close connect/socket.ts")(page).click(); } }),
    name: "discard-dialog-closing",
    surface: DISCARD,
    doc: "From closing an unsaved file.",
    actions: { "discard-dialog.confirm-close": confirm("Discard Changes") },
  },
  {
    ...socket({ watch: edited(), steps: async (page) => { await button("File options")(page).click(); await item("Discard Changes…")(page).click(); await confirm("Discard Changes")(page).click(); } }),
    name: "discard-dialog-pending",
    surface: DISCARD,
    actions: {},
  },
  {
    ...socket({ watch: edited(), call: { "documents.reload": { error: "open connect/socket.ts: permission denied" } }, steps: async (page) => { await button("File options")(page).click(); await item("Discard Changes…")(page).click(); await confirm("Discard Changes")(page).click(); } }),
    name: "discard-dialog-error",
    surface: DISCARD,
    actions: {},
  },
];
