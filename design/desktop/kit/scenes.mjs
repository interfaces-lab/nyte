// The states on the boards. Each is sample data and the clicks that reach it, in the format of shipped/desktop/kit.
import { ago, chat, CHATS, chatPane, desk, NYTE, transcript, turn } from "../../shipped/desktop/kit/sample.mjs";
import { ASK } from "../../shipped/desktop/kit/samples/shell.mjs";
import { bench, BRANCH, CHANGES as CHANGED, changesTab, status, tab, THREAD, withBench } from "../../shipped/desktop/kit/samples/workbench.mjs";

const ALL = [...CHATS, chat("type", "Type scale notes", 1440), chat("menu", "Menu bar shortcuts", 2880, { unread: true })];
const REPOSITORY = { owner: "nyte-ai", name: "nyte", remote: "origin", url: "https://github.com/nyte-ai/nyte" };
const github = (rest = {}) => ({ "github.status": { gh: "ready", login: "samito", repository: REPOSITORY, ...rest } });
const TITLE = "Back off when the socket drops";
const BODY = "Waits double up to 30 seconds, and waking the machine starts them over.";

const button = (page, name) => page.getByRole("button", { name, exact: true }).first();
const at = (position) => ({ "nyte.desktop.sidebar-position.v1": position });
const settle = (page) => page.waitForTimeout(500);
/** Leaves the pointer on the window's margin, where it hovers nothing. */
const rest = (page) => page.mouse.move(640, 797);

const TABS = [
  changesTab(),
  tab("browser_1", "browser", { url: "http://localhost:3000" }),
  tab("terminal_1", "terminal", { owner: "user" }, { terminal: "term_1" }),
];
const TERMINALS = {
  terminals: [{ id: "term_1", folder: NYTE, title: "zsh", columns: 80, rows: 24, pid: 4120, busy: false, started_at: Date.parse(ago(20)) }],
};
const WATCH = { "chats.watch": { chats: ALL, pinned: [], more: false }, "terminals.watch": TERMINALS, "activity.watch": { records: [ASK] } };

/** Brings the window to a layout: what the workbench does, then what the sidebar does. */
const reach = ({ workbench = "open", navigation = "shown", position = "left" }) => async (page) => {
  const bar = page.getByRole("navigation", { name: "Chats", exact: true });
  if (workbench !== "closed" && workbench !== "icons") await button(page, "Open workbench panel").click();
  if (workbench === "covering") await button(page, "Maximize workbench").click();
  if (workbench === "icons") await button(page, "Collapse workbench").click();
  if (navigation === "hidden" || navigation === "peek") await page.keyboard.press("Meta+b");
  await settle(page);
  if (navigation === "peek") {
    await page.mouse.move(640, 400);
    await page.mouse.move(...{ right: [1278, 400], above: [640, 2], left: [2, 400] }[position]);
  }
  if (navigation === "list") await bar.getByRole("button", { name: "nyte", exact: true }).first().click();
  if (navigation === "menu") await button(page, "More").click();
  await settle(page);
};

const shell = (name, doc, position, more = {}) => ({
  ...withBench({ tabs: TABS, watch: { ...WATCH, ...more.watch }, call: { ...github(), "terminals.start": {}, ...more.call } }),
  name,
  doc,
  storage: at(position),
  steps: async (page) => {
    await reach({ position, ...more })(page);
    await more.steps?.(page);
    if (more.navigation !== "peek") await rest(page);
  },
  ...(more.width === undefined ? {} : { width: more.width }),
});

const cold = transcript(CHATS[3], [turn("cold", 181, "Where does cold start spend its time?", "Most of it loads fonts. The window paints 90 ms after they arrive.")]);
const TWO = {
  "desks.watch": { desks: [{ ...desk(chatPane("chat_retry"), chatPane("chat_cold")).desks[0], benches: bench(TABS).desks[0].benches }] },
  "turns.watch": [{ when: { chat: "chat_retry" }, value: THREAD }, { when: { chat: "chat_cold" }, value: cold }],
};

export const SHELL = [
  [
    shell("left-closed", "Today's layout. The rail sits inside the chat, on the side the workbench opens from.", "left", { workbench: "closed" }),
    shell("left-beside", "Today's layout. The pane header is cut to ⋯ and the workbench toggle.", "left"),
    shell("left-covering", "Today's layout. Maximized, or a window too narrow for both. The strip starts with Chat, to go back.", "left", { workbench: "covering" }),
    shell("left-pane-menu", "The same pane header in all four positions: ⋯, Close when split, and the workbench toggle. Open in New Window and Maximize Pane need a menu bar item first.", "left", {
      workbench: "icons",
      width: 1440,
      watch: TWO,
      steps: (page) => button(page, "Pane options").click(),
    }),
  ],
  [
    shell("right-closed", "The rail and the workbench toggle move to the left of the chat.", "right", { workbench: "closed" }),
    shell("right-beside", "The whole row mirrors: workbench, chat, sidebar. The workbench strip clears the traffic lights.", "right"),
    shell("right-covering", "The workbench covers the chat and still clears the traffic lights.", "right", { workbench: "covering" }),
  ],
  [
    shell("right-hidden-closed", "The chat holds both top corners. Its header clears the traffic lights and the sidebar toggle.", "right", { workbench: "closed", navigation: "hidden" }),
    shell("right-hidden-beside", "The workbench clears the traffic lights. The chat clears the toggle.", "right", { navigation: "hidden" }),
    shell("right-hidden-covering", "The workbench strip clears both corners.", "right", { workbench: "covering", navigation: "hidden" }),
    shell("right-peek", "Hidden, with the pointer at the right edge. The sidebar floats and nothing resizes.", "right", { navigation: "peek" }),
  ],
  [
    shell("above-closed", "The sidebar becomes a bar: the open folder has its chats as tabs.", "above", { workbench: "closed" }),
    shell("above-beside", "The bar clears the traffic lights, so no pane has to.", "above"),
    shell("above-covering", "The bar stays. The workbench covers the chat only.", "above", { workbench: "covering" }),
    shell("above-peek", "Hidden, with the pointer at the top edge. The bar floats over the pane headers.", "above", { navigation: "peek" }),
    shell("above-list", "The folder button opens the full chat list, with a filter on top. ⌘K still searches everything.", "above", { navigation: "list" }),
    shell("above-menu", "What the bar no longer shows, in one fixed order.", "above", { navigation: "menu" }),
  ],
  [
    shell("below-closed", "The first header clears the traffic lights only. The bar hides from its ⋯ menu or with ⌘B.", "below", { workbench: "closed" }),
    shell("below-beside", "Panes reach the top.", "below"),
    shell("below-covering", "The workbench strip clears the traffic lights.", "below", { workbench: "covering" }),
    undefined,
    shell("below-list", "The list opens upward. Below has no peek: a floating bar would cover the composer.", "below", { navigation: "list" }),
  ],
];

const job = (name, state) => ({ name, state, url: `${REPOSITORY.url}/actions/runs/90/job/${name}` });
const FAILING = [
  ...["test (macos-latest)", "test (ubuntu-latest)", "typecheck"].map((name) => job(name, "failed")),
  ...["lint", "docs"].map((name) => job(name, "passed")),
  job("release", "skipped"),
];
const pull = (rest = {}) =>
  github({ pull_request: { number: 482, title: TITLE, url: `${REPOSITORY.url}/pull/482`, state: "open", head: BRANCH.branch, base: "main", checks: FAILING, ...rest } });

const tracks = (upstream, rest = {}) => status({ repository: { ...BRANCH, upstream }, ...rest });
const EVEN = { name: "origin/backoff", ahead: 0, behind: 0 };
const NONE = { "git.changes": { files: [] }, "git.patches": { patches: [] } };
const SINCE = { kind: "branch", base: "main" };
const commits = [
  ["a41c0de9f27b6d1c", "Keep one socket per server", 60],
  ["5d20b7e41c9ad3f8", "Move dialing out of the window", 190],
  ["e93f6a07b8d25c14", "Name the listener set", 1500],
  ["17bc48d6e0fa9253", "Close sockets on quit", 1620],
  ["c8052ef1a7643bd9", "Add a guide to reconnecting", 3000],
  ["72d19be05ac4f836", "Show the socket's state in Settings", 4500],
  ["0be64f7d913ca825", "Test the socket on a slow network", 6000],
  ["94ac2173de5b80f6", "Drop the old connection banner", 7500],
].map(([id, subject, minutes], index, all) => ({ id, parents: [all[index + 1]?.[0] ?? "0f4d2b9c6e8a1735"], author: "Sam Ito", email: "sam@example.com", time: Date.parse(ago(minutes)) / 1000, subject }));

const write = (text) => (page) => page.getByRole("textbox", { name: "Commit message" }).fill(text);
const scope = (query) => async (page) => {
  await page.locator("[data-slot=changes-panel]").getByRole("button", { name: /^Uncommitted/u }).click();
  if (query !== undefined) await page.getByPlaceholder("Search commits").fill(query);
};

/** The Changes panel, cut out of the window it is in. */
const changes = (name, doc, { on, watch, call, width = 1294, ...more } = {}) => ({
  ...withBench({
    tabs: [changesTab(on)],
    watch: { ...WATCH, "git.watch": tracks(undefined), ...watch },
    call: { ...github(), "git.log": { commits, more: true }, ...call },
  }),
  ...more,
  name,
  doc,
  width,
  crop: "[data-slot=changes-panel]",
  steps: async (page) => {
    await button(page, "Open workbench panel").click();
    await settle(page);
    await more.steps?.(page);
    await rest(page);
    await settle(page);
  },
});

const EDITED = CHANGED.slice(0, 2);
/** The chat's last turn, with the files it wrote. */
const RECORDED = {
  ...THREAD,
  runs: [{ ...THREAD.runs[0], before: "before_retry", after: "after_retry", changes: { files: EDITED.map(({ path, added, removed }) => ({ path, added, removed })), added: 49, removed: 0 } }],
};
const FIXING = { watch: { "git.watch": tracks(EVEN) }, call: pull(), steps: write("Fix the reconnect tests on macOS") };

export const CHANGES = [
  [
    changes("ready", "The head reads branch, pull request, commit, in that order. A part with nothing to say is absent. The branch opens the menu Nyte Code already has: switch, create, push.", { steps: write(`${TITLE}\n\n${BODY}`) }),
    changes("fixing", "Checks fail and the fix is not committed yet. The pull request folds to one row, so the commit box stays.", FIXING),
    changes("checks", "The same row, open. The agent gets the names and links, because the app has no logs to send. A name opens GitHub.", { on: SINCE, watch: { "git.watch": tracks(EVEN) }, call: pull(), steps: (page) => button(page, "Failed 3 failing").click() }),
    changes("merged", "Only Switch to main. Pull and Delete Branch wait for server calls.", { on: SINCE, watch: { "git.watch": tracks(EVEN) }, call: pull({ state: "merged" }) }),
    changes("ahead", "Nothing left to commit, so pushing takes the place of the commit box.", { watch: { "git.watch": tracks({ ...EVEN, ahead: 2 }, { files: [] }) }, call: { ...github(), ...NONE } }),
    changes("push-failed", "Says what failed, then the reason Git gave. A commit that fails keeps its message below this.", {
      watch: { "git.watch": tracks({ ...EVEN, ahead: 1, behind: 1 }, { files: [] }) },
      call: { ...github(), ...NONE, "git.push": { outcome: "rejected", detail: "The branch on GitHub has commits this one doesn’t." } },
      steps: (page) => button(page, "Push").click(),
    }),
    changes("clean", "On main with nothing to do. One row and no disabled buttons.", { watch: { "git.watch": status({ files: [], repository: { ...BRANCH, branch: "main", upstream: { name: "origin/main", ahead: 0, behind: 0 } } }) }, call: { ...github(), ...NONE } }),
  ],
  [
    changes("commit-menu", "Three choices, down from eight. New branches come from the branch menu, and Push and Create Pull Request appear when there is nothing to commit.", { steps: async (page) => { await write(TITLE)(page); await button(page, "More commit actions").click(); } }),
    changes("file-menu", "Comment and Revert, which are two buttons on every file today. Revert also uses the Refresh icon today.", { steps: async (page) => { await write(TITLE)(page); await page.getByRole("button", { name: /^Options for connect/u }).first().click(); } }),
    changes("scope-menu", "Commits join the scopes, with search on top.", { watch: { "turns.watch": RECORDED }, steps: scope() }),
    changes("searching", "Scopes step aside while you type.", { watch: { "turns.watch": RECORDED }, steps: scope("socket") }),
    changes("no-match", "Says how far it looked, and offers to look further.", { watch: { "turns.watch": RECORDED }, steps: scope("flicker") }),
    changes("commit-picked", "A commit is read only, so there is no head.", { on: { kind: "commit", oid: commits[1].id, base: commits[1].parents[0] } }),
    changes("narrow", "At 360, the narrowest a workbench gets.", { ...FIXING, width: 986 }),
    changes("dark", "Only the colors change.", { ...FIXING, dark: true }),
  ],
];
