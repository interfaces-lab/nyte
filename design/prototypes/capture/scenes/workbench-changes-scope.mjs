// What the Changes tab compares, and the list of files in it.
import { CHANGES, COMMITS } from "../samples/workbench.mjs";
import { box, button, changes, check, COMMITS_MENU, field, FILTERS, first, item, openCommits, openScope, openTree, radio, RECORDED, RUNS, SCOPE, SIDEBAR, tree, turns, viewed } from "../samples/workbench-changes.mjs";

export default [
  {
    ...changes(undefined, { watch: turns(RUNS), call: RECORDED, steps: openScope }),
    name: "scope-menu",
    surface: SCOPE,
    actions: {
      "scope-menu.uncommitted": radio(/^Uncommitted/u),
      "scope-menu.staged": radio(/^Staged/u),
      "scope-menu.unstaged": radio(/^Unstaged/u),
      "scope-menu.branch": radio(/^Since main/u),
      "scope-menu.commits": item(/^Commits/u),
      "scope-menu.chat": radio(/^This Chat/u),
      "scope-menu.turn": radio(/^Latest/u),
      "scope-menu.all-turns": check("Show All Turns"),
    },
  },
  {
    ...changes(undefined, { watch: turns(RUNS), call: RECORDED, steps: async (page) => {
      await openScope(page);
      await check("Show All Turns")(page).click();
    } }),
    name: "scope-menu-all-turns",
    surface: SCOPE,
    actions: {},
  },
  { ...changes(undefined, { call: { "git.refs": { branches: [], remotes: [] } }, steps: openScope }), name: "scope-menu-no-default-branch", surface: SCOPE, actions: {} },
  {
    ...changes(undefined, { call: { "git.log": { commits: COMMITS, more: true } }, steps: openCommits }),
    name: "commits-menu",
    surface: COMMITS_MENU,
    actions: { "commits-menu.commit": radio(new RegExp(`^${first.subject}`, "u")), "commits-menu.older": item("Load Older Commits") },
  },
  { ...changes(undefined, { call: { "git.log": undefined }, steps: openCommits }), name: "commits-menu-loading", surface: COMMITS_MENU, actions: {} },
  { ...changes(undefined, { call: { "git.log": { commits: [], more: false } }, steps: openCommits }), name: "commits-menu-empty", surface: COMMITS_MENU, actions: {} },
  {
    ...changes(undefined, { steps: openTree }),
    name: "changes-files",
    surface: SIDEBAR,
    actions: {
      "changes-files.filter": field("Filter changed files"),
      "changes-files.filters": button("Change file filters"),
      "changes-files.view-all": box("Mark all files viewed"),
      "changes-files.file": (page) => tree(page).filter({ hasText: "socket.ts" }),
      "changes-files.folder": (page) => tree(page).filter({ hasText: "connect" }),
      "changes-files.resize": (page) => page.getByRole("separator", { name: "Resize side panel" }),
      "changes-files.resize-keys": null,
    },
  },
  { ...changes(undefined, { steps: async (page) => { await openTree(page); await field("Filter changed files")(page).fill("back"); } }), name: "changes-files-filtered", surface: SIDEBAR, actions: {} },
  { ...changes(undefined, { steps: async (page) => { await openTree(page); await field("Filter changed files")(page).fill("billing"); } }), name: "changes-files-no-match", surface: SIDEBAR, actions: {} },
  { ...changes(undefined, { storage: viewed(Object.fromEntries(CHANGES.map((one) => [one.path, one.id]))), steps: openTree }), name: "changes-files-all-viewed", surface: SIDEBAR, actions: { "changes-files.view-all": box("Mark all files not viewed") } },
  { ...changes(undefined, { storage: viewed({ [CHANGES[0].path]: CHANGES[0].id }), steps: openTree }), name: "changes-files-some-viewed", surface: SIDEBAR, actions: {} },
  {
    ...changes(undefined, { steps: async (page) => { await openTree(page); await button("Change file filters")(page).click(); } }),
    name: "change-filters-menu",
    surface: FILTERS,
    actions: {
      "change-filters.added": check("Added"),
      "change-filters.modified": check("Modified"),
      "change-filters.deleted": check("Deleted"),
      "change-filters.untracked": check("Untracked"),
      "change-filters.conflicted": check("Conflicted"),
      "change-filters.all": radio("All Files"),
      "change-filters.viewed": radio("Viewed"),
      "change-filters.not-viewed": radio("Not Viewed"),
    },
  },
  {
    ...changes(undefined, { steps: async (page) => { await openTree(page); await button("Change file filters")(page).click(); await check("Added")(page).click(); } }),
    name: "change-filters-menu-checked",
    surface: FILTERS,
    doc: "Statuses keep the menu open.",
    actions: {},
  },
];
