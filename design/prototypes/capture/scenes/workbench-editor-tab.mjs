// The Editor tab with its files, menus, path and empty state.
import { NYTE } from "../sample.mjs";
import { editorTab, EDITS, fileTab, PATHS, status, withBench } from "../samples/workbench.mjs";
import { button, click, CRUMBS, DEEP, documents, edited, EDITOR, editor, EDITOR_KEYS, EMPTY, file, GUIDE, HOSTS, HTML, item, maximize, OPEN_FILES, openCrumb, OPTIONS, PAGE, page, panel, SOCKET, socket } from "../samples/workbench-editor.mjs";

export default [
  {
    ...editor([SOCKET, "connect/backoff.ts"], { steps: (page) => file("backoff.ts")(page).hover() }),
    name: "editor-tab",
    surface: EDITOR,
    actions: {
      "editor.back": button("Go back"),
      "editor.forward": button("Go forward"),
      "editor.select-file": file("socket.ts"),
      "editor.close-file": button("Close connect/backoff.ts"),
      "editor.open-files": button("Open files"),
      "editor.open-code": button("Open in Nyte Code"),
      "editor.options": button("File options"),
      "editor.search": button("Search Files"),
      "editor.sidebar": button("Editor Sidebar"),
      ...EDITOR_KEYS,
    },
  },
  {
    ...editor([GUIDE]),
    name: "editor-tab-markdown",
    surface: EDITOR,
    actions: { "editor.markdown-document": button("Document"), "editor.markdown-source": button("Source"), "editor.markdown-key": null },
  },
  { ...editor([GUIDE], { steps: click(button("Source")) }), name: "editor-tab-markdown-source", surface: EDITOR, actions: {} },
  {
    ...editor([PAGE], { watch: documents(page(PAGE, HTML)) }),
    name: "editor-tab-html",
    surface: EDITOR,
    actions: { "editor.open-browser": button("Open in Browser") },
  },
  { ...editor([SOCKET, fileTab("connect/dial.ts", true)], { steps: click(file("dial.ts")) }), name: "editor-tab-preview", surface: EDITOR, doc: "The next preview replaces the file in italics.", actions: {} },
  { ...socket({ watch: edited() }), name: "editor-tab-unsaved", surface: EDITOR, actions: {} },
  {
    ...editor([SOCKET, "connect/backoff.ts", "connect/backoff.test.ts", "connect/dial.ts", "connect/jitter.ts", "connect/listener-set.ts", "package.json"]),
    name: "editor-tab-overflow",
    surface: EDITOR,
    doc: "Files with no room for a tab are only in the Open files menu.",
    actions: { "editor.open-files": button("Open files") },
  },
  { ...editor([SOCKET], { steps: async (page) => { await maximize(page); await button("Editor Sidebar")(page).click(); } }), name: "editor-tab-sidebar-open", surface: EDITOR, actions: {} },
  {
    ...editor([HOSTS], { watch: documents(page("hosts", "127.0.0.1\tlocalhost\n255.255.255.255\tbroadcasthost\n::1\tlocalhost\n"), page(HOSTS, "127.0.0.1\tlocalhost\n255.255.255.255\tbroadcasthost\n::1\tlocalhost\n")) }),
    name: "editor-tab-external-file",
    surface: EDITOR,
    actions: {},
  },
  {
    ...socket({ steps: async (page) => {
      await page.evaluate(() => (navigator.clipboard.writeText = () => Promise.reject(new Error("Write permission denied."))));
      await button("File options")(page).click();
      await item("Copy Path")(page).click();
    } }),
    name: "editor-tab-copy-error",
    surface: EDITOR,
    actions: {},
  },
  {
    ...withBench({ tabs: [editorTab()], watch: { "git.watch": status({ files: [] }) } }),
    name: "editor-empty",
    surface: EMPTY,
    actions: {
      "editor-empty.query": (page) => panel(page).getByRole("combobox", { name: "Go to file" }),
      "editor-empty.show-explorer": button("Show Explorer"),
      "editor-empty.search": button(/^Search in Files/u),
    },
  },
  { ...withBench({ tabs: [editorTab()] }), name: "editor-empty-with-changes", surface: EMPTY, actions: { "editor-empty.change": button(/^socket\.ts/u) } },
  { ...withBench({ tabs: [editorTab()], steps: async (page) => { await maximize(page); await button("Show Explorer")(page).click(); } }), name: "editor-empty-explorer-open", surface: EMPTY, actions: {} },
  {
    ...withBench({ tabs: [editorTab()], steps: (page) => panel(page).getByRole("combobox").fill("con") }),
    name: "editor-empty-typing",
    surface: EMPTY,
    actions: { "editor-empty.match": (page) => panel(page).getByRole("option").first() },
  },
  { ...withBench({ tabs: [editorTab()], watch: { "files.watch": undefined }, call: { "files.list": undefined }, steps: (page) => panel(page).getByRole("combobox").fill("sock") }), name: "editor-empty-loading", surface: EMPTY, actions: {} },
  { ...withBench({ tabs: [editorTab()], steps: (page) => panel(page).getByRole("combobox").fill("billing") }), name: "editor-empty-no-match", surface: EMPTY, actions: {} },
  {
    ...editor([SOCKET, "connect/backoff.ts", "connect/dial.ts"], { steps: click(button("Open files")) }),
    name: "open-files-menu",
    surface: OPEN_FILES,
    actions: { "open-files.pick": item("connect/backoff.ts") },
  },
  {
    ...socket({ watch: edited(), steps: click(button("File options")) }),
    name: "file-options-menu",
    surface: OPTIONS,
    doc: "Unsaved, so Save File and Discard Changes are on.",
    actions: {
      "file-options.save": item(/^Save File/u),
      "file-options.copy-path": item("Copy Path"),
      "file-options.copy-relative": item("Copy Relative Path"),
      "file-options.reveal": item("Reveal in Finder"),
      "file-options.blame": item("Git Blame", "menuitemcheckbox"),
      "file-options.discard": item("Discard Changes…"),
    },
  },
  { ...socket({ steps: click(button("File options")) }), name: "file-options-menu-clean", surface: OPTIONS, actions: {} },
  { ...withBench({ tabs: [editorTab()], steps: click(button("File options")) }), name: "file-options-menu-no-file", surface: OPTIONS, actions: {} },
  { ...editor([HOSTS], { watch: documents(page("hosts", "127.0.0.1\tlocalhost\n"), page(HOSTS, "127.0.0.1\tlocalhost\n")), steps: click(button("File options")) }), name: "file-options-menu-external", surface: OPTIONS, actions: {} },
  {
    ...socket({ steps: openCrumb }),
    name: "file-breadcrumbs",
    surface: CRUMBS,
    actions: { "breadcrumbs.folder": button("connect"), "breadcrumbs.file": (page) => page.getByRole("dialog", { name: "connect" }).getByRole("treeitem", { name: /dial\.ts/u }) },
  },
  {
    ...editor([DEEP], { watch: { ...documents(page(DEEP, EDITS["connect/backoff.ts"].new)), "files.watch": { cursor: "12", root: NYTE, files: [...PATHS, DEEP] } }, steps: click(button("…")) }),
    name: "file-breadcrumbs-folded",
    surface: CRUMBS,
    actions: { "breadcrumbs.hidden": button("…"), "breadcrumbs.hidden-folder": item("packages") },
  },
  { ...editor(["package.json"]), name: "file-breadcrumbs-root-file", surface: CRUMBS, actions: {} },
];
