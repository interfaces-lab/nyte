// The Changes panel as a review page: the decisions, and a scene for each. A scene is the patched app in a state, then
// what the design adds, drawn into the page by sketch.js with the app's own parts. None of it is built.
//
// A scene's `doc` is the decision and is the frame's heading on the board. It starts with where the decision stands:
//   Decided      build it as drawn
//   First step   build this before the fuller version beside it
//   Later        waits on another row
//   Open         needs the check its `build` names
//   Not taken    kept for the reason, which the doc gives
// `build` is what building it takes: what the app has today, what is new, and what to check first.
import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { ago, chat, CHATS, NYTE, turn } from "../../../shipped/desktop/kit/sample.mjs";
import { AGENTS, ASK } from "../../../shipped/desktop/kit/samples/shell.mjs";
import { BRANCH, changesTab, EDITS, repository, stack, THREAD, withBench } from "../../../shipped/desktop/kit/samples/workbench.mjs";

const REPOSITORY = { owner: "nyte-ai", name: "nyte", remote: "origin", url: "https://github.com/nyte-ai/nyte" };
const GITHUB = { "github.status": { gh: "ready", login: "samito", repository: REPOSITORY } };
const WATCH = { "chats.watch": { chats: CHATS, pinned: [], more: false }, "activity.watch": { records: [ASK] } };

const button = (page, name) => page.getByRole("button", { name, exact: true }).first();
const settle = (page) => page.waitForTimeout(500);

const here = import.meta.dirname;
const WANTED = ["Button", "Checkbox", "ChangeStats", "FileTypeIcon", "Icon", "Kbd", "Spinner", "SplitButton", "TooltipProvider", "intent", "props", "require_client", "require_react", "require_react_dom"];
let found;
/** Where the built app keeps each part: the chunk that exports it, and the short name it exports it under. */
async function parts() {
  if (found !== undefined) return found;
  found = {};
  const assets = resolve(here, "../out/app/assets");
  for (const name of (await readdir(assets)).filter((one) => one.endsWith(".js"))) {
    const text = await readFile(resolve(assets, name), "utf8");
    const exported = text.slice(text.lastIndexOf("\nexport {"));
    for (const part of WANTED) {
      const match = new RegExp(`[{,]\\s*${part}(?:\\s+as\\s+([\\w$]+))?\\s*(?=[,}])`, "u").exec(exported);
      // `props` is a common name, so it is StyleX's only in the chunk that has the icons.
      if (match !== null && (part !== "props" || /[{,]\s*Icon\s+as\s/u.test(exported))) found[part] ??= [name, match[1] ?? part];
    }
  }
  return found;
}

/** Hands the page the app's parts and the sketches drawn with them. */
async function prepare(page) {
  await page.evaluate(async (where) => {
    const got = {};
    for (const [part, [chunk, short]] of Object.entries(where)) got[part] = (await import(`/assets/${chunk}`))[short];
    window.nyteParts = { ...got, React: got.require_react(), ...got.require_client(), ...got.require_react_dom() };
  }, await parts());
  await page.addScriptTag({ content: await readFile(resolve(here, "sketch.js"), "utf8") });
}

/** Draws one sketch, by its name in sketch.js. */
const draw = (name, options = {}) => (page) => page.evaluate(([sketch, given]) => window.sketch[sketch](given), [name, options]);

const UNPUSHED = { repository: { ...BRANCH, upstream: undefined } };
const SOCKET = repository(["connect/socket.ts", "docs/reconnect.md"], UNPUSHED);
const ALL = repository(Object.keys(EDITS), UNPUSHED);
const PANEL = "[data-slot=changes-panel]";

/** The Changes panel, cut out of the window it is in. `files` is the repository it shows, `crop` what the frame keeps. */
const scene = (name, doc, build, { steps, files = ALL, tabs = [changesTab()], layout, watch, call, crop = PANEL, ...more } = {}) => ({
  ...withBench({ tabs, layout, watch: { ...WATCH, ...files.watch, ...watch }, call: { ...GITHUB, ...files.call, ...call } }),
  ...more,
  name,
  doc,
  build,
  width: 1294,
  crop,
  steps: async (page) => {
    await button(page, "Open workbench panel").click();
    await settle(page);
    await prepare(page);
    await steps?.(page);
    await page.mouse.move(640, 797);
    await settle(page);
  },
});

const viewed = (paths) => ({
  "nyte.desktop.changes-viewed.v1": { [`${NYTE}\u0000uncommitted`]: { touchedAt: Date.parse(ago(5)), files: Object.fromEntries(paths.map((path) => [path, { digest: `blob_${path}`, at: Date.parse(ago(5)) }])) } },
});
const fold = async (page, paths) => {
  for (const path of paths) await button(page, `Collapse ${path}`).click();
};
/** Two line comments put in the composer the way the app does it today, from the button beside a hovered line. */
const quote = async (page) => {
  await page.evaluate(() => {
    document.querySelector("[data-changes-stack]").scrollTop = 300;
  });
  await settle(page);
  for (const [line, words] of [[35, "Clear the timer in close too, or a closed socket dials again."], [40, "Reset the backoff only after the socket opens."]]) {
    await page.locator("[data-changes-stack] [data-column-number]").filter({ hasText: new RegExp(`^\\s*${String(line)}\\s*$`, "u") }).first().hover();
    await page.locator("[data-utility-button]").first().click();
    await page.getByRole("textbox", { name: "Comment" }).fill(words);
    await button(page, "Add to Chat").click();
  }
};

// The reviewer: a side chat of the chat that wrote the change, on another model.
const CODEX = { provider: "codex-cli", id: "codex-cli-gpt-5-6" };
const REVIEWER = chat("review", "Review uncommitted changes", 3, { parent: "chat_retry", side: true, model: CODEX });
const FOUND = `Two things in \`connect/socket.ts\`. The rest reads correctly.

1. **Line 35, a bug.** \`close()\` leaves this timer running, so a socket closed on purpose opens again after the wait.
2. **Line 40, a suggestion.** \`wake()\` can run twice in a row. The second reset is harmless, but the second \`open()\` is not awaited.

\`backoff.ts\` doubles the wait up to 30 s and \`reset()\` starts it over. Both tests cover that.`;
const REVIEW = {
  read_through: "1",
  chat: { id: REVIEWER.id, title: REVIEWER.title, folder: NYTE, held: false, model: CODEX, parent: { chat: "chat_retry", run: "run_retry", call: "" } },
  turns: [turn("review", 3, "Review the uncommitted changes: 5 files, +73 -9. Bugs first, each with its file and line.", FOUND)],
  runs: [{ id: "run_review", status: "completed", created_at: ago(3), ended_at: ago(2) }],
  inbox: [],
};
const SIDE_TAB = { id: "side_review", kind: "side" };
const reviewing = {
  tabs: [changesTab(), SIDE_TAB],
  layout: { root: stack(["changes_1", SIDE_TAB.id], SIDE_TAB.id) },
  watch: { "models.watch": AGENTS, "turns.watch": [{ when: { chat: REVIEWER.id }, value: REVIEW }, { when: {}, value: THREAD }] },
  call: {
    "chats.list": [{ when: { side: true }, value: { chats: [REVIEWER] } }, { when: {}, value: { chats: [] } }],
    "chats.read": [{ when: { chat: REVIEWER.id }, value: REVIEW }, { when: {}, value: THREAD }],
  },
};

const SEEN = ["connect/backoff.test.ts", "connect/backoff.ts"];

/** A row per step of a review, in the order a review takes them. The last row is what was drawn and not taken. */
export const ROWS = [
  // Read: a large diff stays readable.
  [
    scene(
      "read-queue",
      "Decided. A viewed file folds, the toolbar counts how many are done, and five keys move through the rest.",
      "Viewed state exists (workbench/changes-viewed.ts) and folding is by hand. New: fold on viewed, the count, and the keys. Open: whether the key strip shows, or the keys are listed in the menu only.",
      { storage: viewed(SEEN), steps: async (page) => { await fold(page, SEEN); await draw("queue")(page); } },
    ),
    scene(
      "read-generated",
      "Decided. Lock files and generated code fold into one row at the end, and count as one.",
      "Graphite, Claude Code and tuicr fold these by rule. New: the rule for what is generated (linguist-generated in .gitattributes, and lock file names), and the order: source, tests, config, then generated. Today files are in path order. Tests stay open.",
      { storage: viewed(SEEN), steps: async (page) => { await fold(page, Object.keys(EDITS)); await draw("folded")(page); } },
    ),
  ],
  // Comment: what you say stays in the diff, and goes out as one message.
  [
    scene(
      "comment-pinned",
      "Decided. A comment stays under its lines until it is sent, and can be edited or removed.",
      "Today the diff holds one comment box and drops it on Add to Chat (workbench/changes-stack.tsx). New: a store of comments per chat, each placed again by its code as the diff changes (placeComment in workbench/diff-comment.ts), or shown as outdated when its lines are gone.",
      { files: SOCKET, steps: draw("pinned", { top: 300 }) },
    ),
    scene(
      "comment-sent",
      "Decided. A review is sent from the composer, which holds a chip per comment. The chat keeps what was said.",
      "The chips exist today. New: the comment stays pinned once its chip is made, and sending marks every comment sent and sets the review mark to the latest run's snapshot.",
      { files: SOCKET, crop: "#root", steps: async (page) => { await quote(page); await draw("pinned", { top: 300 })(page); } },
    ),
  ],
  // Next round: only what changed since the review.
  [
    scene(
      "round-banner",
      "Decided. When the agent changes files after a review is sent, the panel offers the difference and stays put.",
      "Graphite's hide reviewed changes works this way. New: the review mark, kept per chat. The banner shows when a run later than the mark changed files, and goes when it is taken or dismissed.",
      { files: SOCKET, steps: draw("sinceBanner") },
    ),
    scene(
      "round-scope",
      "Decided. Since your review shows only what changed after the mark. It is read only, so the commit box is gone.",
      "The same join This Chat uses (threadComparison in packages/sdk/src/view/git-changes.ts), from the mark's snapshot to the latest run's. New: the scope and its row in the scope menu. The mark needs no ref in the repository: the server keeps a run's snapshot through its retention window, so an old mark can expire.",
      { files: SOCKET, steps: draw("sinceScope") },
    ),
    scene(
      "round-answered",
      "Open. The agent's answer sits under the comment it answers. You resolve a comment, the agent does not.",
      "Check first: can a reply be tied to one comment? Each excerpt would carry an ID the agent names back, as T3 Code's review comments do. Without that, answers stay in the chat and a sent comment shows only Sent and Resolve.",
      { files: SOCKET, steps: draw("answered") },
    ),
  ],
  // Readiness: where the state of a review shows.
  [
    scene(
      "ready-local",
      "Decided. While the work is local, one row under the branch: files viewed, comments to send, a reviewer at work.",
      "The viewed count is client state today. The comment count comes with pinned comments, and the reviewer with its side chat's run. A part with nothing to say is absent, and so is the row.",
      { steps: draw("readinessRow") },
    ),
    scene(
      "ready-failing",
      "Decided. Once a pull request is open, the head lists what stands before a merge. A group opens only where something is wrong.",
      "Status and Checks come from github.status today, and Ask Agent to Fix is in the redesign patch. New data: teammates' reviews, and Branch against the base. Tests has no source yet: leave the row out until it has one.",
      { steps: draw("readinessHead", { state: "failing" }) },
    ),
    scene(
      "ready-to-merge",
      "Decided. Nothing is wrong, so nothing is open: three groups, a line for each row.",
      "Ready to merge needs the pull request's mergeable state, which github.status does not carry.",
      { steps: draw("readinessHead", { state: "ready" }) },
    ),
  ],
  // Reviewer: a second agent reads the change.
  [
    scene(
      "reviewer-start",
      "First step. Review starts a second agent on what the panel shows. You start it. It does not run after every turn.",
      "No server work, and a review after every turn would cost a run per turn. It makes a side chat of this chat on the reviewer's model (chats.create with side_of) and sends it the patch the panel holds, since a side chat has no shell to run git with. New: the button, the prompt, and where the reviewer's model is chosen.",
      { steps: draw("reviewButton") },
    ),
    scene(
      "reviewer-chat",
      "First step. The reviewer answers in a side chat tab. It reads and cannot edit. Add to Chat hands a finding to the author.",
      "Drawn with the side chat as it ships. Side chats are held to the tools that read and never write into the main chat (server/chats/side.go). Check first: the Codex harness opens its thread with full access (packages/agent/src/harness/codex.ts), so that limit may not reach it. The row in ready-local follows this chat's run.",
      { ...reviewing, crop: "[data-nyte-workbench]" },
    ),
    scene(
      "reviewer-findings",
      "Later. Findings sit in the diff as comments from another author, each with Dismiss and a fix sent to the author.",
      "Graphite and Codex show theirs this way. Waits on pinned comments. New: a tool the reviewer calls once per finding, with a path, a line and its words. Ask Claude to Fix makes the finding a pinned comment, so it goes out with the next review.",
      { files: SOCKET, steps: draw("findings") },
    ),
  ],
  // Not taken.
  [
    scene("not-taken-panel-send", "Not taken. Send from the panel: a second send beside the composer's, and a second primary button beside Commit and Push.", "Graphite sends a review this way, with Finish review.", { files: SOCKET, steps: draw("sendFromPanel") }),
    scene("not-taken-local-list", "Not taken. The list while the work is local: most rows are empty before a pull request, and it takes a third of the panel.", undefined, { steps: draw("readinessHead", { state: "local" }) }),
    scene("not-taken-side-list", "Not taken. The list beside the diff: at this width it wraps the code, and the file tree uses the same column.", undefined, { steps: draw("readinessSide", { state: "local" }) }),
    scene("not-taken-hunks", "Not taken. Keep or Undo on every edit: a click per edit, and it repeats staging. It stays in the code window.", "Zed removed it for external agents in February 2026, and its users called that a regression.", { files: SOCKET, steps: draw("hunks") }),
    scene("not-taken-chapters", "Not taken for now. The author orders its change into chapters: the case for it is vendor claims only.", "Plannotator, Linear and Graphite's Code Tours ship it. One report says it fails on commits of several hundred lines. It would need a contract with the agent.", { files: SOCKET, steps: draw("chapters") }),
  ],
];
