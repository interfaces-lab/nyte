// The Nyte Code window itself: its sidebar head, folder menu, status bar and branches.
import { button, CHANGES, codeWindow, item, READY, REPOSITORY } from "../samples/code.mjs";

const AWAY = { kind: "away", reason: "the connection dropped", since: 1767268800000, unstable: false };
const REFUSED = { kind: "refused", reason: "protocol", message: "This server is too old for this version of Nyte. Update the server, then connect again." };

const window = (name, rest) => codeWindow({ name: `code-window${name}`, surface: "desktop-workbench/Nyte Code window", actions: {}, ...rest });
const menu = (name, rest) => codeWindow({ name: `code-workspace-menu${name}`, surface: "desktop-workbench/Workspace menu", steps: (page) => button("nyte")(page).click(), ...rest });
const status = (name, rest) => codeWindow({ name: `code-status-bar${name}`, surface: "desktop-workbench/Status bar", actions: {}, ...rest });
const bar = (page) => page.getByRole("contentinfo", { name: "Status bar" });
const server = (state, rest = {}) => ({ call: { "language.status": { servers: [{ ...READY.servers[0], state, ...rest }] } } });

const AHEAD = { ...REPOSITORY, upstream: { ...REPOSITORY.upstream, ahead: 2, behind: 1 } };
const git = (repository) => ({ "git.watch": { cursor: "1", repository, files: CHANGES } });
const REFS = {
  branch: "sam/backoff",
  branches: [
    { name: "main", commit: "41d0c92e1f7a", upstream: "origin/main" },
    { name: "sam/backoff", commit: "8f2c41d7b3e0", upstream: "origin/sam/backoff" },
    { name: "sam/cold-start", commit: "c7710be49a25" },
    { name: "release/0.4", commit: "9e8d1a30f6bc", upstream: "origin/release/0.4" },
  ],
  remotes: ["origin"],
};
const branches = (name, { refs = REFS, call = {}, repository = AHEAD, then, ...rest } = {}) =>
  codeWindow({
    name: `code-branches${name}`,
    surface: "desktop-workbench/Branches popover",
    server: { watch: git(repository), call: { ...(refs === undefined ? {} : { "git.refs": refs }), ...call } },
    steps: async (page) => {
      await bar(page).getByTitle(/Switch branch$/u).click();
      await then?.(page);
    },
    actions: {},
    ...rest,
  });
const popover = (page) => page.getByRole("dialog", { name: "Git branches" });

export default [
  window("", {
    doc: "Dragging the sidebar's edge resizes it from 250 to 420. Double-click resets it.",
    actions: {
      "code.switch-nyte": (page) => page.getByRole("group", { name: "Window" }).getByRole("button", { name: "Nyte", exact: true }),
      "code.view-files": button("Files"),
      "code.view-search": button("Search"),
      "code.view-changes": button("Changes (4)"),
      "code.workspace-menu": button("nyte"),
      "code.new-file": button("New File"),
      "code.new-folder": button("New Folder"),
      "code.toggle-sidebar": button("Hide sidebar"),
      "code.resize-sidebar": (page) => page.getByRole("separator", { name: "Resize sidebar" }),
      ...Object.fromEntries(
        "palette quick-open symbol workspace-symbol line sidebar search find replace new-file new-window open-folder close-tab split terminal new-terminal chat problems settings review-next review-keep review-undo review-comment"
          .split(" ")
          .map((name) => [`code.${name}-key`, null]),
      ),
    },
  }),
  window("-sidebar-closed", { query: { sidebar: "0" }, actions: { "code.toggle-sidebar": button("Show sidebar") } }),
  window("-away", {
    server: { state: AWAY },
    doc: "What was open stays open while the server is away.",
    actions: { "code.retry-connection": button("Retry") },
  }),
  window("-refused", { server: { state: REFUSED }, actions: { "code.retry-connection": button("Retry") } }),
  window("-no-host", { needs: { code: false }, doc: "In a browser, with no desktop app: no window switch, Open Folder or New Window." }),

  menu("", {
    actions: {
      "workspace-menu.open-folder": item("Open Folder…", false),
      "workspace-menu.commands": item("Command Menu", false),
      "workspace-menu.settings": item("Settings…", false),
    },
  }),
  menu("-no-host", { needs: { code: false }, actions: { "workspace-menu.commands": item("Command Menu", false), "workspace-menu.settings": item("Settings…", false) } }),

  status("", {
    server: {
      watch: {
        "language.diagnostics": {
          diagnostics: [
            { range: { start: { line: 27, character: 11 }, end: { line: 27, character: 21 } }, severity: 1, message: "Type 'string' is not assignable to type 'number'.", source: "ts", code: 2322 },
            { range: { start: { line: 22, character: 12 }, end: { line: 22, character: 16 } }, severity: 2, message: "'most' is declared but never used.", source: "ts", code: 6133 },
          ],
        },
      },
    },
    actions: {
      "status.branch": (page) => bar(page).getByTitle(/Switch branch$/u),
      "status.problems": (page) => bar(page).getByTitle("Problems: 1 error, 1 warning"),
      "status.terminal": (page) => bar(page).getByRole("button", { name: "Terminal", exact: true }),
      "status.caret": (page) => bar(page).getByRole("button", { name: /^Ln / }),
      "status.language": (page) => bar(page).getByRole("button", { name: "TypeScript", exact: true }),
    },
  }),
  status("-no-file", { tab: null, doc: "With no file in front, the caret and language are absent." }),
  status("-no-repository", { server: { watch: { "git.watch": { cursor: "1", files: [] } } } }),
  status("-server-starting", { server: server("starting") }),
  status("-server-working", { server: server("ready", { progress: { title: "Loading project", percentage: 62 } }) }),
  status("-server-failed", {
    server: server("failed", { message: "exit status 1" }),
    actions: { "status.server": (page) => bar(page).getByRole("button", { name: "typescript-language-server failed" }) },
  }),
  status("-server-missing", {
    server: server("missing"),
    actions: { "status.server": (page) => bar(page).getByRole("button", { name: "typescript-language-server missing" }) },
  }),
  status("-review", {
    server: { watch: { "review.watch": { files: [{ path: "src/connect/socket.ts", base: "", created: false, chats: ["chat_retry"], version: 1 }, { path: "docs/reconnect.md", base: "", created: false, chats: ["chat_retry"], version: 1 }] } } },
    actions: { "status.review": (page) => bar(page).getByTitle("Next Edit to Review") },
  }),

  branches("", {
    repository: { ...AHEAD, upstream: { ...AHEAD.upstream, ahead: 0, behind: 0 } },
    actions: {
      "branches.switch": (page) => popover(page).getByRole("button", { name: /^main/ }),
      "branches.new-name": (page) => page.getByRole("textbox", { name: "New branch name" }),
      "branches.create": (page) => popover(page).getByRole("button", { name: "Create" }),
    },
  }),
  branches("-ahead", { actions: { "branches.push": (page) => popover(page).getByRole("button", { name: "Push ↑2" }) } }),
  branches("-loading", { refs: undefined }),
  branches("-empty", { refs: { branches: [], remotes: [] } }),
  branches("-busy", {
    doc: "While a branch is checked out, its rows and field wait.",
    then: (page) => popover(page).getByRole("button", { name: /^main/ }).click(),
  }),
  branches("-error", {
    call: { "git.checkout": { error: "Your local changes to src/connect/socket.ts would be overwritten by checkout." } },
    then: (page) => popover(page).getByRole("button", { name: /^main/ }).click(),
  }),
];
