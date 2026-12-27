// The commit bar in the Changes tab, its menu, and the branch's pull request.
import { NYTE } from "../sample.mjs";
import { BRANCH, status } from "../samples/workbench.mjs";
import { BAR, button, changes, CHECKS, click, COMMIT_MENU, field, github, openCommitMenu, PASSED, pick, PULL, pull, radio, REPOSITORY, WORKED, write } from "../samples/workbench-changes.mjs";

export default [
  {
    ...changes(undefined, { call: github(), steps: write }),
    name: "commit-bar",
    surface: BAR,
    actions: {
      "commit.message": field("Commit message"),
      "commit.primary": button("Commit and Push Changes"),
      "commit.more": button("More commit actions"),
    },
  },
  { ...changes(undefined, { call: github() }), name: "commit-bar-message-empty", surface: BAR, actions: {} },
  {
    ...changes(undefined, { call: github(), steps: async (page) => {
      await pick("Create Branch and Commit Changes…")(page);
      await field("New branch name")(page).fill("fix/backoff");
    } }),
    name: "commit-bar-branch-prompt",
    surface: BAR,
    actions: { "commit.branch-name": field("New branch name"), "commit.branch-cancel": button("Cancel") },
  },
  { ...changes(undefined, { call: github(), steps: async (page) => { await write(page); await button("Commit and Push Changes")(page).click(); } }), name: "commit-bar-running", surface: BAR, actions: {} },
  { ...changes(undefined, { call: { ...github(), ...WORKED }, steps: async (page) => { await write(page); await button("Commit and Push Changes")(page).click(); } }), name: "commit-bar-success", surface: BAR, actions: {} },
  {
    ...changes(undefined, { call: { ...github(), ...WORKED }, steps: pick("Commit and Create Pull Request") }),
    name: "commit-bar-pull-request-created",
    surface: BAR,
    actions: { "commit.result-link": (page) => page.getByRole("link", { name: `${REPOSITORY.url}/pull/482` }) },
  },
  {
    ...changes(undefined, {
      call: { ...github(), ...WORKED, "git.push": { outcome: "rejected", detail: "Updates were rejected because the remote has work you do not have locally." } },
      steps: async (page) => { await write(page); await button("Commit and Push Changes")(page).click(); },
    }),
    name: "commit-bar-error",
    surface: BAR,
    actions: {},
  },
  { ...changes(undefined, { storage: { "nyte.desktop.changes-commit-action.v2": "pull-request" }, call: { "github.status": { gh: "missing" } } }), name: "commit-bar-blocked", surface: BAR, actions: {} },
  {
    ...changes(undefined, { watch: { "git.watch": status({ repository: { root: NYTE, head: BRANCH.head } }) }, call: github(), steps: write }),
    name: "commit-bar-detached",
    surface: BAR,
    doc: "Hovering the button says HEAD is detached, so there is no branch.",
    actions: {},
  },
  {
    ...changes(undefined, { call: github(), steps: openCommitMenu }),
    name: "commit-menu",
    surface: COMMIT_MENU,
    actions: {
      "commit-menu.branch-commit": radio("Create Branch and Commit Changes…"),
      "commit-menu.branch-commit-push": radio("Create Branch, Commit and Push…"),
      "commit-menu.branch": radio("Create Branch…"),
      "commit-menu.commit": radio("Commit Changes"),
      "commit-menu.commit-push": radio("Commit and Push Changes"),
      "commit-menu.commit-pull-request": radio("Commit and Create Pull Request"),
      "commit-menu.push": radio("Push Branch"),
      "commit-menu.pull-request": radio("Create Pull Request"),
    },
  },
  { ...changes(undefined, { call: github(), steps: click(button("More commit actions")) }), name: "commit-menu-disabled", surface: COMMIT_MENU, doc: "With no message, the rows that commit are off.", actions: {} },
  { ...changes(undefined, { call: { "github.status": undefined }, steps: openCommitMenu }), name: "commit-menu-github-unread", surface: COMMIT_MENU, actions: {} },
  {
    ...changes(undefined, { call: pull(CHECKS), steps: async (page) => {
      await page.getByRole("region", { name: "Pull request" }).getByRole("button").click();
      await page.waitForTimeout(300);
    } }),
    name: "pull-request-status",
    surface: PULL,
    actions: {
      "pull-request.open": (page) => page.getByRole("link", { name: /^#482/u }),
      "pull-request.checks": (page) => page.getByRole("region", { name: "Pull request" }).getByRole("button"),
      "pull-request.check": (page) => page.getByRole("link", { name: /check$/u }),
    },
  },
  { ...changes(undefined, { call: pull(PASSED) }), name: "pull-request-status-passed", surface: PULL, actions: {} },
  { ...changes(undefined, { call: pull([], { draft: true }) }), name: "pull-request-status-draft", surface: PULL, actions: {} },
  { ...changes(undefined, { call: pull(PASSED, { state: "merged" }) }), name: "pull-request-status-merged", surface: PULL, actions: {} },
  { ...changes(undefined, { call: pull(CHECKS, { state: "closed" }) }), name: "pull-request-status-closed", surface: PULL, actions: {} },
];
