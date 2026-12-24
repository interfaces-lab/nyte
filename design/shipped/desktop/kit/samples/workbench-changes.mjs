// What the Changes scenes share: their data, and ways to find and reach each control.
import { ago, NYTE } from "../sample.mjs";
import { BRANCH, CHANGES, changesTab, COMMITS, diffs, repository, status, THREAD, withBench } from "./workbench.mjs";

export const area = (name) => `desktop-workbench/${name}`;
export const PANEL = area("Changes panel");
export const STACK = area("Diff stack");
export const BAR = area("Commit bar");
export const COMMIT_MENU = area("Commit actions menu");
export const PULL = area("Pull request status");
export const SCOPE = area("Change scope menu");
export const COMMITS_MENU = area("Commits submenu");
export const OPTIONS = area("Changes options menu");
export const SIDEBAR = area("Changed files sidebar");
export const FILTERS = area("Change file filters menu");
export const COMMENT = area("Diff comment box");
export const FIND = area("Find in changes");
export const REVERT = area("Revert changes dialog");

export const button = (name) => (page) => page.getByRole("button", { name, exact: true });
export const item = (name, role = "menuitem") => (page) => page.getByRole(role, { name, exact: typeof name === "string" });
export const radio = (name) => item(name, "menuitemradio");
export const check = (name) => item(name, "menuitemcheckbox");
export const field = (name) => (page) => page.getByRole("textbox", { name, exact: true });
export const panel = (page) => page.locator("[data-slot=changes-panel]");
export const box = (name) => (page) => panel(page).getByRole("checkbox", { name });
export const tree = (page) => page.getByRole("treeitem");
export const click = (find) => (page) => find(page).click();

export const changes = (scope, rest = {}) => withBench({ tabs: [changesTab(scope)], ...rest });
export const REST = { "changes.scope": (page) => panel(page).getByRole("button", { name: /^Uncommitted/u }) };

/** One edited file, whose diff shows from the top of the panel. */
export const SOCKET = repository(["connect/socket.ts", "docs/reconnect.md"]);
export const socket = (rest = {}) => changes(undefined, { ...SOCKET, ...rest, watch: { ...SOCKET.watch, ...rest.watch }, call: { ...SOCKET.call, ...rest.call } });

export const odd = (path, kind, rest = {}) => ({ path, status: kind, id: `blob_${path}`, added: 0, removed: 0, ...rest });
export const NOTICES = [
  odd("docs/images/reconnect.png", "modified", { binary: true }),
  odd("scripts/connect.sh", "modified", { patch: "" }),
  odd("sidebar/chat-row.tsx", "conflicted"),
  odd("test/reconnects.json", "modified", { limit: 1_048_576 }),
];

export const viewed = (entries) => ({
  "nyte.desktop.changes-viewed.v1": {
    [`${NYTE}\u0000uncommitted`]: { touchedAt: Date.parse(ago(5)), files: Object.fromEntries(Object.entries(entries).map(([path, digest]) => [path, { digest, at: Date.parse(ago(5)) }])) },
  },
});
export const look = (options) => ({ "nyte.desktop.changes-view-options.v1": { [NYTE]: { options, updatedAt: Date.parse(ago(5)) } } });

export const run = (id, minutes, files, rest = {}) => ({
  id: `run_${id}`,
  status: "completed",
  created_at: ago(minutes),
  ended_at: ago(minutes - 1),
  before: `before_${id}`,
  after: `after_${id}`,
  ...(files === 0 ? {} : { changes: { files: CHANGES.slice(0, files).map(({ path, added, removed }) => ({ path, added, removed })), added: 1, removed: 0 } }),
  ...rest,
});
export const RUNS = [run("one", 40, 2), run("two", 30, 0), run("three", 22, 1), run("retry", 16, 4, { usage: THREAD.runs[0].usage })];
export const turns = (runs) => ({ "turns.watch": { ...THREAD, runs } });
export const RECORDED = { "git.changes": [
  { when: { old: "before_one", new: "after_one" }, value: { files: CHANGES.slice(0, 2) } },
  { when: { old: "before_three", new: "after_three" }, value: { files: CHANGES.slice(1, 2) } },
  { when: { old: "before_retry", new: "after_retry" }, value: { files: CHANGES.slice(0, 4) } },
  { when: {}, value: diffs(CHANGES)["git.changes"] },
] };

export const REPOSITORY = { owner: "nyte-ai", name: "nyte", remote: "origin", url: "https://github.com/nyte-ai/nyte" };
export const github = (rest = {}) => ({ "github.status": { gh: "ready", login: "samito", repository: REPOSITORY, ...rest } });
export const pull = (checks, rest = {}) =>
  github({ pull_request: { number: 482, title: "Back off when the socket drops", url: `${REPOSITORY.url}/pull/482`, state: "open", head: BRANCH.branch, base: "main", checks, ...rest } });
export const job = (name, state, linked = true) => ({ name, state, ...(linked ? { url: `${REPOSITORY.url}/actions/runs/90/job/${name}` } : {}) });
export const CHECKS = [job("check", "passed"), job("test", "failed"), job("desktop", "pending"), job("release", "skipped", false)];
export const PASSED = [job("check", "passed"), job("test", "passed"), job("desktop", "passed")];

export const WORKED = { "git.stage": {}, "git.unstage": {}, "git.commit": {}, "git.branch": {}, "git.push": { outcome: "pushed" }, "github.create_pull_request": { outcome: "created", number: 482, url: `${REPOSITORY.url}/pull/482` } };
export const write = (page) => field("Commit message")(page).fill("Back off when the socket drops");
export const openCommitMenu = async (page) => {
  await write(page);
  await button("More commit actions")(page).click();
};
export const pick = (name) => async (page) => {
  await openCommitMenu(page);
  await radio(name)(page).click();
};
export const openScope = (page) => REST["changes.scope"](page).click();
export const openCommits = async (page) => {
  await openScope(page);
  await item(/^Commits/u)(page).click();
  await page.waitForTimeout(200);
};
export const openOptions = click(button("More changes options"));
export const openTree = click(button("Show file tree"));
export const openFind = async (page) => {
  await page.locator("[data-changes-stack]").click({ position: { x: 300, y: 120 } });
  await page.keyboard.press("Meta+f");
};
export const find = async (page, query) => {
  await openFind(page);
  await field("Find in changes")(page).fill(query);
  await page.waitForTimeout(300);
};
export const gutter = (page, index) => page.locator("[data-changes-stack] [data-column-number]").nth(index);
export const revert = (path) => click(button(`Revert ${path}`));
export const confirm = (name) => (page) => page.getByRole("alertdialog").getByRole("button", { name, exact: true });

export const empty = (name, scope, rest, doc) => ({ ...changes(scope, rest), name: `changes-panel-${name}`, surface: PANEL, ...(doc === undefined ? {} : { doc }), actions: {} });
export const none = { watch: { "git.watch": status({ files: [] }) }, call: diffs([]) };
export const first = COMMITS[0];
