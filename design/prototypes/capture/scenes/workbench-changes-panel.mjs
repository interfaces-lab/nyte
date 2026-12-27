// The Changes tab, its options menu and its revert dialog.
import { NYTE } from "../sample.mjs";
import { BRANCH, diffs, repository, status } from "../samples/workbench.mjs";
import { box, button, changes, check, click, confirm, empty, first, item, none, NOTICES, openOptions, openTree, OPTIONS, PANEL, radio, REST, REVERT, revert, run, socket, turns } from "../samples/workbench-changes.mjs";

export default [
  {
    ...changes(),
    name: "changes-panel",
    surface: PANEL,
    actions: {
      ...REST,
      "changes.refresh": button("Refresh changes"),
      "changes.options": button("More changes options"),
      "changes.toggle-sidebar": button("Show file tree"),
      "changes.filter-key": null,
      "changes.refresh-key": null,
      "changes.whitespace-key": null,
    },
  },
  { ...changes(undefined, { steps: openTree }), name: "changes-panel-sidebar-open", surface: PANEL, actions: { "changes.toggle-sidebar": button("Hide file tree") } },
  empty("loading", undefined, { watch: { "git.watch": undefined } }),
  empty("clean", undefined, none),
  empty("nothing-staged", { kind: "staged" }, none),
  empty("nothing-unstaged", { kind: "unstaged" }, none),
  empty("chat-empty", { kind: "thread" }, { watch: turns([run("retry", 16, 0)]), call: diffs([]) }),
  empty("turn-empty", { kind: "turn", turn_id: "run_retry" }, { watch: turns([run("retry", 16, 0)]), call: diffs([]) }),
  empty("branch-empty", { kind: "branch", base: "main" }, { call: diffs([]) }),
  empty("commit-empty", { kind: "commit", oid: first.id, base: first.parents[0] }, { call: diffs([]) }),
  empty("not-a-repository", undefined, { watch: { "git.watch": status({ repository: undefined, files: [] }) } }),
  empty("error", { kind: "branch", base: "main" }, { call: { "git.changes": { error: "fatal: bad revision 'main...'" } } }, "The reason shows on hover."),
  empty("detached", undefined, { watch: { "git.watch": status({ repository: { root: NYTE, head: BRANCH.head } }) } }),
  empty("unborn", undefined, { watch: { "git.watch": status({ repository: { root: NYTE, branch: "main" } }) } }),
  {
    ...changes(undefined, { ...repository(["connect/socket.ts"], { extra: NOTICES }), steps: click(box("Mark test/reconnects.json viewed")) }),
    name: "changes-panel-mark-notice",
    surface: PANEL,
    actions: {},
  },
  {
    ...changes(undefined, { steps: async (page) => {
      await openOptions(page);
      await item(/^Layout/u)(page).click();
      await page.waitForTimeout(200);
    } }),
    name: "changes-options-menu",
    surface: OPTIONS,
    actions: {
      "changes-options.layout": item(/^Layout/u),
      "changes-options.layout-unified": radio("Unified"),
      "changes-options.layout-split": radio("Split"),
      "changes-options.whitespace": check(/^Ignore Whitespace/u),
      "changes-options.word-wrap": check("Word Wrap"),
      "changes-options.filter": item(/^Filter Files/u),
      "changes-options.collapse-all": item("Collapse All Files"),
      "changes-options.refresh": item(/^Refresh Changes/u),
    },
  },
  {
    ...changes(undefined, { steps: async (page) => {
      await openOptions(page);
      await item("Collapse All Files")(page).click();
      await openOptions(page);
    } }),
    name: "changes-options-menu-all-collapsed",
    surface: OPTIONS,
    actions: { "changes-options.collapse-all": item("Expand All Files") },
  },
  {
    ...socket({ steps: revert("connect/socket.ts") }),
    name: "revert-dialog",
    surface: REVERT,
    actions: { "revert-dialog.cancel": confirm("Cancel"), "revert-dialog.confirm": confirm("Revert Changes") },
  },
  {
    ...changes(undefined, { steps: revert("connect/backoff.test.ts") }),
    name: "revert-dialog-delete",
    surface: REVERT,
    actions: { "revert-dialog.confirm": confirm("Delete File") },
  },
  { ...socket({ steps: async (page) => { await revert("connect/socket.ts")(page); await confirm("Revert Changes")(page).click(); } }), name: "revert-dialog-pending", surface: REVERT, actions: {} },
  {
    ...socket({ call: { "git.unstage": {}, "git.discard": { error: "error: unable to unlink old 'connect/socket.ts': Permission denied" } }, steps: async (page) => { await revert("connect/socket.ts")(page); await confirm("Revert Changes")(page).click(); } }),
    name: "revert-dialog-error",
    surface: REVERT,
    actions: {},
  },
];
