import {
  at,
  attachments,
  BACKOFF,
  BACKOFF_TEST,
  button,
  call,
  changed,
  child,
  edit,
  going,
  image,
  mcp,
  messages,
  MODELS,
  NYTE,
  open,
  PROMPT,
  read,
  RUNNING,
  said,
  search,
  shell,
  SOCKET,
  STEPS,
  thought,
  thread,
  turn,
} from "../samples/chat.mjs";

const press =
  (name, exact = false) =>
  (page) =>
    messages(page).getByRole("button", { name, exact });
const link = (name) => (page) => messages(page).getByRole("link", { name });
const settle = (page, ms = 500) => page.waitForTimeout(ms);
/** Opens the only group of steps, then each line named. */
const unfolded =
  (...lines) =>
  async (page) => {
    await messages(page).locator("button[aria-expanded]").first().click();
    for (const line of lines) await press(line)(page).first().click();
    await page.mouse.move(700, 640);
    await settle(page);
  };
/** Opens lines that stand alone: a finished turn with one step draws it with no group around it. */
const alone =
  (...lines) =>
  async (page) => {
    for (const line of lines) await press(line)(page).first().click();
    await page.mouse.move(700, 640);
    await settle(page);
  };
/** A finished turn with these steps, or one still going. */
const done = (steps, rest) => thread({ steps, ...rest });
const working = (steps, rest) => thread({ turns: [open("retry", 1, PROMPT)], steps, run: RUNNING, ...rest });
const failedStep = (step, text) => ({ ...step, outcome: "error", text });
const stoppedStep = (step) => ({ ...step, outcome: "stopped", text: undefined });
const unknownStep = (step) => ({ ...step, outcome: "unknown", text: undefined });

const group = (scene) => ({ surface: "desktop-chat/Step group", ...scene });
const THINKING = thought(
  "plan",
  2,
  "**Finding the reconnect loop**\n\nThe socket retries at once when it closes. I need the place that schedules it, and to know whether anything else reconnects by itself.",
  6,
);

const line = (scene) => ({ surface: "desktop-chat/Tool call line", ...scene });
const LINES = [
  read("socket", 9, SOCKET),
  search("find", 12, "reconnect", "packages/sdk/src/connect", {
    text: "socket.ts:41: reconnect();\nsocket.ts:88: function reconnect() {\nlive.ts:12: // reconnects with the socket",
  }),
  call(
    "files",
    14,
    "find_files",
    "search",
    { pattern: "**/*.test.ts", path: "packages/sdk" },
    { text: "src/connect/connection.test.ts\nsrc/connect/live.test.ts\nsrc/view/tasks.test.ts" },
  ),
  call(
    "list",
    16,
    "list",
    "list",
    { path: "packages/sdk/src/connect" },
    { text: "attachments.ts\nconnection.ts\nindex.ts\nlive.ts\noutbox.ts\npairing.ts\nsocket.ts" },
  ),
  call("skill", 18, "Skill", "other", { skill: "nyte-design" }, { text: "" }),
];
const LONG_OUTPUT = Array.from(
  { length: 1400 },
  (_, row) => `packages/sdk/src/view/file-${String(row).padStart(4, "0")}.ts:${String(row % 90)}: reconnect`,
).join("\n");

const cmd = (scene) => ({ surface: "desktop-chat/Shell call", ...scene });
const TEST_OUTPUT = " ✓ src/connect/backoff.test.ts (2 tests) 14ms\n\n Test Files  1 passed (1)\n      Tests  2 passed (2)\n   Duration  412ms";

const edits = (scene) => ({ surface: "desktop-chat/Edit call", ...scene });
const OLD = `function onClose() {
  if (halted()) return;
  state.set({ kind: "away" });
  reconnect();
}

function onOpen() {
  state.set({ kind: "open" });
}
`;
const NEW = `function onClose() {
  if (halted()) return;
  state.set({ kind: "away" });
  tries += 1;
  timer = setTimeout(reconnect, wait(tries));
}

function onOpen() {
  tries = 0;
  state.set({ kind: "open" });
}
`;
const BLOBS = {
  "git.blob": [
    { when: { id: `old:${SOCKET}` }, value: { blob: { text: OLD } } },
    { when: { id: `new:${SOCKET}` }, value: { blob: { text: NEW } } },
  ],
};
const EDITED = edit("wire", 58, SOCKET, [changed(SOCKET, 4, 1)]);

const plan = (scene) => ({ surface: "desktop-chat/Plan call", ...scene });
const PLAN = [
  ["Find what reconnects", "completed"],
  ["Wait between tries, with jitter", "completed"],
  ["Reset the wait when the machine wakes", "in_progress"],
  ["Test the timing", "pending"],
].map(([step, status]) => ({ step, status }));

const cards = (scene) => ({ surface: "desktop-chat/Tool card", ...scene });
const ISSUES = mcp(
  "issues",
  20,
  "linear",
  "List issues",
  { team: "NYT", query: "reconnect", open: true },
  { text: "NYT-412  Reconnects hammer the server after sleep   In Progress\nNYT-398  Two windows, two sockets                      Backlog" },
);
const SCRIPT = call(
  "script",
  26,
  "codemode",
  "script",
  {
    code: 'const issues = await tools.mcp__linear__list_issues({ query: "reconnect" });\nconst open = issues.filter((issue) => issue.state !== "Done");\n\nfor (const issue of open) {\n  await tools.mcp__linear__get_issue({ id: issue.id });\n}\nreturn open.length;',
  },
  {
    text: "2",
    calls: [
      {
        id: "n1",
        name: "mcp__linear__list_issues",
        label: "List issues",
        tool: { kind: "other", title: "List issues", extension: "mcp__linear" },
        input: { query: "reconnect" },
        outcome: "ok",
        created_at: at(26),
      },
      {
        id: "n2",
        name: "mcp__linear__get_issue",
        label: "Get issue",
        tool: { kind: "other", title: "Get issue", extension: "mcp__linear" },
        input: { id: "NYT-412" },
        outcome: "ok",
        created_at: at(27),
      },
      {
        id: "n3",
        name: "mcp__linear__get_issue",
        label: "Get issue",
        tool: { kind: "other", title: "Get issue", extension: "mcp__linear" },
        input: { id: "NYT-398" },
        outcome: "error",
        text: "Rate limited. Try again in 20 s.",
        created_at: at(28),
      },
    ],
    more_calls: 4,
  },
);
const browser = (id, seconds, action, input, rest) =>
  call(id, seconds, "browser", "browse", { action, ...input }, { tool: { kind: "browse", extension: "browser" }, text: "", ...rest });
const BROWSED = [
  browser("b1", 30, "open", { url: "http://localhost:5173/chat" }),
  browser("b2", 31, "click", { ref: "e14" }),
  browser("b3", 33, "type", { ref: "e22", text: "Reconnect", submit: true }),
  browser("b4", 35, "console", {}, { text: "[log] waiting 250 ms\n[log] waiting 500 ms\n[log] open" }),
  browser("b5", 36, "capture", {}, { images: [image("sidebar-right.png")] }),
];

const web = (scene) => ({ surface: "desktop-chat/Web call", ...scene });
const FOUND = call(
  "web",
  20,
  "web_search",
  "search",
  { query: "exponential backoff with jitter" },
  {
    tool: { kind: "fetch", title: "Search the web", extension: "web" },
    text: [
      ["Exponential Backoff And Jitter", "https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/"],
      ["Exponential backoff", "https://en.wikipedia.org/wiki/Exponential_backoff"],
      ["Retry strategy", "https://cloud.google.com/storage/docs/retry-strategy"],
      ["WebSocket: close event", "https://developer.mozilla.org/en-US/docs/Web/API/WebSocket/close_event"],
      ["Reconnecting", "https://react.dev/reference/react/useEffect"],
      ["Backoff in Go", "https://pkg.go.dev/github.com/cenkalti/backoff"],
    ]
      .map(([title, url]) => `## [${title}](${url})\n\nText from the page.`)
      .join("\n\n"),
  },
);
const PAGE = call(
  "page",
  24,
  "web_fetch",
  "fetch",
  { url: "https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/" },
  { tool: { kind: "fetch", title: "Read a page", extension: "web" }, text: "" },
);

const asked = (scene) => ({ surface: "desktop-chat/Question and secret records", ...scene });
const QUESTIONS = {
  questions: [
    { header: "Longest wait", question: "How long may the longest wait be?" },
    { header: "Wake", question: "Should waking the machine start over?" },
  ],
};
const question = (rest) => call("ask", 30, "question", "ask", QUESTIONS, { tool: { kind: "ask", title: "Ask", extension: "question" }, ...rest });
const secret = (id, seconds, rest) =>
  call(
    id,
    seconds,
    "request_secret",
    "ask",
    { name: "GITHUB_TOKEN", label: "GitHub token", reason: "To open the pull request." },
    { tool: { kind: "ask", title: "Ask for a secret", extension: "secrets" }, ...rest },
  );

const agents = (scene) => ({ surface: "desktop-chat/Subagent row", ...scene });
const delegated = (id, seconds, title, rest) =>
  call(id, seconds, "delegate", "delegate", { title, task: title, background: rest?.background }, { child: `chat_${id}`, text: "", ...rest });
const KIDS = [
  child("audit", "Audit the socket", 2, { status: "running", activity: { kind: "tool", name: "read", tool: { kind: "read" }, input: { path: SOCKET } } }),
  child("windows", "Check the code window", 2, { status: "running", activity: { kind: "thinking" } }),
  child("ios", "Check the iOS client", 2, { status: "running", activity: { kind: "writing" } }),
  child("docs", "Update the server notes", 2, { status: "running", waiting: 1 }),
  child("bench", "Measure wake to open", 2, { status: "running", retrying: true }),
  child("lint", "Lint the package", 3, { status: "failed" }),
  child("types", "Check the types", 3, { status: "completed", unread: true }),
  child("log", "Read the server log", 3, { status: "stopped" }),
];
const DELEGATED = KIDS.map((kid, index) => (kid.status === "running" ? going : (step) => step)(delegated(kid.id.slice(5), 20 + index, kid.title)));

export default [
  // Step group
  {
    ...done([THINKING, ...STEPS.slice(1)]),
    ...group({
      name: "step-group",
      doc: "The usual state once a run ends. A click with Shift held, or one that ends a text selection, does not open it.",
      actions: { "step-group.toggle": press(/^Edited 2 files/) },
    }),
  },
  {
    ...done([THINKING, ...STEPS.slice(1)]),
    ...group({
      name: "step-group-expanded",
      steps: unfolded("Finding the reconnect loop"),
      actions: { "step-group.thought": press("Finding the reconnect loop") },
    }),
  },
  {
    ...working([THINKING, ...STEPS.slice(1, 5), shell("types", 66, "pnpm check", ""), going(shell("test", 70, "pnpm --dir packages/sdk test backoff"))]),
    ...group({
      name: "step-group-running",
      doc: "The preview stays at the newest step until it is scrolled up.",
      actions: { "step-group.open-preview": "[data-step-preview]", "step-group.scroll-preview": null },
    }),
  },
  {
    ...working([], {
      live: [
        { id: "think", kind: "thinking", text: "**Finding the reconnect loop**\n\nThe socket retries at once when it closes. I need the place that schedules" },
      ],
    }),
    ...group({ name: "step-group-thinking" }),
  },
  { ...done([THINKING]), ...group({ name: "step-group-thought", doc: "Reasoning alone: its title and how long it took.", steps: unfolded() }) },
  {
    ...done([thought("plan", 2, "**Finding the reconnect loop**", 6)]),
    ...group({ name: "step-group-no-content", doc: "Reasoning with a title and no text has nothing to open." }),
  },
  {
    ...done([
      edit("a", 20, SOCKET, [changed(SOCKET, 9, 4)]),
      edit("b", 25, BACKOFF, [changed(BACKOFF, 38, 0, "added")]),
      failedStep(shell("t", 30, "pnpm check"), "1 error"),
      failedStep(shell("u", 34, "pnpm check"), "1 error"),
    ]),
    ...group({ name: "step-group-trouble" }),
  },
  {
    ...done(
      Array.from({ length: 224 }, (_, index) =>
        read(`r${String(index)}`, 2 + index / 4, `${NYTE}/packages/sdk/src/view/file-${String(index).padStart(3, "0")}.ts`),
      ),
    ),
    ...group({
      name: "step-group-long",
      doc: "A group draws its last 200 steps.",
      steps: async (page) => {
        await unfolded()(page);
        await page.evaluate(() => document.querySelector('[aria-label="Messages"]').scrollTo(0, 0));
        await settle(page);
      },
      actions: { "step-group.show-earlier": press("Show 24 earlier steps") },
    }),
  },

  // Tool call line
  {
    ...done(LINES),
    ...line({
      name: "tool-line",
      steps: unfolded(/^Searched/),
      actions: { "tool-line.open-file": link("Read socket.ts"), "tool-line.toggle": press(/^Searched/) },
    }),
  },
  {
    ...done(LINES),
    ...line({
      name: "tool-line-peek",
      steps: async (page) => {
        await unfolded()(page);
        await press(/^Listed/)(page).hover();
        await settle(page, 1200);
      },
      actions: { "tool-line.peek": press(/^Listed/) },
    }),
  },
  { ...working([going(LINES[0]), going(LINES[1]), going(LINES[2]), going(LINES[3])]), ...line({ name: "tool-line-running" }) },
  {
    ...done([failedStep(LINES[0], "No such file"), stoppedStep(LINES[1]), unknownStep(LINES[3]), failedStep(LINES[2], "Bad pattern")]),
    ...line({ name: "tool-line-ended", doc: "Failed, stopped and interrupted. The verb goes, and the kind of tool follows the name.", steps: unfolded() }),
  },
  {
    ...done([search("find", 12, "reconnect", undefined, { text: LONG_OUTPUT })]),
    ...line({
      name: "tool-line-long-output",
      steps: async (page) => {
        await alone(/^Searched/)(page);
        const more = press(/^Show \d+ KB more$/)(page);
        await more.scrollIntoViewIfNeeded();
        await settle(page);
      },
      actions: { "tool-line.show-rest": press(/^Show \d+ KB more$/) },
    }),
  },
  {
    ...done([
      call(
        "shot",
        20,
        "canvas_preview",
        "render",
        {},
        { tool: { kind: "render", title: "Preview" }, images: [image("sidebar-right.png"), image("reconnects.png")], text: "" },
      ),
    ]),
    ...line({ name: "tool-line-images", serve: attachments, steps: alone(), actions: { "tool-line.image": button("Preview sidebar-right.png") } }),
  },

  // Shell call
  {
    ...done([
      shell("test", 20, "pnpm --dir packages/sdk test backoff", TEST_OUTPUT, { input: { description: "run the backoff tests" } }),
      shell("log", 26, "git log --oneline -3", "4f1c2ab Wait between reconnects\n91be03d Move the sidebar to any edge\nc07d5e2 Release 0.4.4"),
    ]),
    ...cmd({
      name: "shell-call",
      steps: async (page) => {
        await unfolded("Run the backoff tests")(page);
      },
      actions: { "shell-call.toggle": press("Run the backoff tests"), "shell-call.copy": button("Copy command") },
    }),
  },
  {
    ...working([going(shell("test", 20, "pnpm --dir packages/sdk test"))], {
      live: [
        {
          id: "test",
          kind: "tool",
          name: "shell",
          tool: { kind: "shell" },
          input: { command: "pnpm --dir packages/sdk test" },
          text: Array.from({ length: 24 }, (_, index) => ` ✓ src/view/file-${String(index)}.test.ts (4 tests) ${String(8 + index)}ms`).join("\n"),
        },
      ],
    }),
    ...cmd({
      name: "shell-call-running",
      doc: "Opened during a run, the output starts at its top and jumps to its end when more arrives.",
      steps: async (page) => {
        await press(/^Running pnpm/)(page).click();
        await settle(page);
      },
    }),
  },
  {
    ...done([
      failedStep(
        shell("check", 20, "pnpm check"),
        "packages/sdk/src/connect/socket.ts:91:3 - error TS2554: Expected 1 arguments, but got 0.\n\n91   wait();\n     ~~~~~~\n\nFound 1 error.",
      ),
      stoppedStep(shell("dev", 30, "tail -f ~/.nyte/server.log")),
    ]),
    ...cmd({ name: "shell-call-ended", doc: "One failed and one stopped.", steps: unfolded("pnpm check") }),
  },
  {
    ...done([shell("test", 20, "pnpm --dir packages/sdk test backoff", TEST_OUTPUT)]),
    ...cmd({
      name: "shell-call-copied",
      steps: async (page) => {
        await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
        await alone(/^Ran pnpm/)(page);
        await button("Copy command")(page).click();
        await page.mouse.move(700, 700);
        await button("Copy command")(page).hover();
        await settle(page, 900);
      },
    }),
  },

  // Edit call
  {
    ...done([edit("backoff", 40, BACKOFF, [changed(BACKOFF, 38, 0, "added")]), EDITED], { call: BLOBS }),
    ...edits({
      name: "edit-call",
      steps: async (page) => {
        await unfolded()(page);
        await press(/^Edited socket\.ts/)(page).click({ position: { x: 5, y: 8 } });
        await settle(page, 1500);
      },
      actions: { "edit-call.toggle": press(/^Edited socket\.ts/), "edit-call.open-file": link("socket.ts") },
    }),
  },
  { ...working([going({ ...EDITED, edits: undefined })]), ...edits({ name: "edit-call-running" }) },
  {
    ...done([
      failedStep({ ...EDITED, edits: undefined }, "The text to replace was not found."),
      stoppedStep({ ...edit("b", 60, BACKOFF, []), edits: undefined }),
      edit("c", 64, BACKOFF_TEST, [{ ...changed(BACKOFF_TEST, 44, 0), old: undefined, new: undefined }]),
    ]),
    ...edits({ name: "edit-call-ended", doc: "One failed, one stopped, and one whose diff was not kept, so it doesn't open.", steps: unfolded() }),
  },
  {
    ...done([EDITED]),
    ...edits({
      name: "edit-call-diff-loading",
      steps: async (page) => {
        await press(/^Edited socket\.ts/)(page)
          .last()
          .click({ position: { x: 5, y: 8 } });
        await settle(page);
      },
    }),
  },
  {
    ...done([EDITED], { call: { "git.blob": { error: "The object is no longer in the repository." } } }),
    ...edits({
      name: "edit-call-diff-failed",
      steps: async (page) => {
        await press(/^Edited socket\.ts/)(page)
          .last()
          .click({ position: { x: 5, y: 8 } });
        await settle(page);
      },
    }),
  },
  {
    ...done([EDITED], { call: { "git.blob": { blob: { truncated: true } } } }),
    ...edits({
      name: "edit-call-diff-unavailable",
      steps: async (page) => {
        await press(/^Edited socket\.ts/)(page)
          .last()
          .click({ position: { x: 5, y: 8 } });
        await settle(page);
      },
    }),
  },

  // Plan call
  {
    ...done([call("plan", 12, "update_plan", "other", { plan: PLAN }, { text: "" })]),
    ...plan({ name: "plan-call", steps: alone(/^Updated plan/), actions: { "plan-call.toggle": press(/^Updated plan/) } }),
  },
  {
    ...done([call("plan", 12, "update_plan", "other", { plan: PLAN }, { text: "" }), call("empty", 14, "update_plan", "other", { plan: [] }, { text: "" })]),
    ...plan({ name: "plan-call-collapsed", doc: "The second plan has no steps, so it is a plain line.", steps: unfolded() }),
  },

  // Tool card
  {
    ...done([ISSUES, SCRIPT, ...BROWSED]),
    ...cards({
      name: "tool-card",
      serve: attachments,
      steps: unfolded(),
      actions: {
        "tool-card.toggle-mcp": press(/^Ran List issues/),
        "tool-card.toggle-script": press(/^Ran script/),
        "tool-card.toggle-browser": press(/^Browsed/),
        "tool-card.image": button("Preview sidebar-right.png"),
      },
    }),
  },
  {
    ...done([ISSUES, SCRIPT, ...BROWSED]),
    ...cards({ name: "tool-card-expanded", height: 1120, serve: attachments, steps: unfolded(/^Ran List issues/, /^Ran script/, /^Browsed/) }),
  },
  {
    ...working([
      going(ISSUES),
      going({ ...SCRIPT, more_calls: 0, calls: SCRIPT.calls.slice(0, 2).map((one, index) => (index === 0 ? one : { ...one, outcome: undefined })) }),
      BROWSED[0],
      going(BROWSED[1]),
    ]),
    ...cards({ name: "tool-card-running", steps: (page) => messages(page).locator("button[aria-expanded]").first().click() }),
  },
  {
    ...done([
      failedStep(ISSUES, "The server needs you to sign in again."),
      BROWSED[0],
      failedStep(BROWSED[1], "Nothing on the page has the ref e14. Take a new snapshot."),
    ]),
    ...cards({ name: "tool-card-failed", steps: unfolded(/List issues/) }),
  },
  {
    ...done([{ ...ISSUES, text: LONG_OUTPUT }]),
    ...cards({
      name: "tool-card-long-output",
      steps: async (page) => {
        await alone(/^Ran List issues/)(page);
        await press(/^Show \d+ KB more$/)(page).scrollIntoViewIfNeeded();
        await settle(page);
      },
      actions: { "tool-card.show-rest": press(/^Show \d+ KB more$/) },
    }),
  },
  {
    ...done([
      browser("n1", 30, "navigate", { to: "reload" }),
      said("s1", 31, "Reloaded."),
      browser("n2", 32, "scroll", { direction: "down" }),
      said("s2", 33, "Further down."),
      browser("n3", 34, "evaluate", { expression: "document.title" }, { text: '"Nyte"' }),
    ]),
    ...cards({
      name: "tool-card-one-step",
      doc: "A single browser step is a plain line, with nothing to open.",
      steps: async (page) => {
        await settle(page);
      },
    }),
  },

  // Web call
  {
    ...done([FOUND, PAGE]),
    ...web({
      name: "web-call",
      steps: unfolded(),
      actions: { "web-call.open-source": link("en.wikipedia.org"), "web-call.open-page": link(/aws\.amazon\.com.*jitter/) },
    }),
  },
  { ...working([going(FOUND), going(PAGE)]), ...web({ name: "web-call-running" }) },
  { ...done([failedStep(FOUND, "The search service is busy."), failedStep(PAGE, "404")]), ...web({ name: "web-call-failed", steps: unfolded() }) },

  // Question and secret records
  {
    ...done([
      question({
        text: "How long may the longest wait be?: 30 s\nShould waking the machine start over?: Yes. People expect it back at once when they open the lid.",
      }),
      secret("saved", 40, { text: "The owner gave GitHub token. It is in /Users/sam/.nyte/secrets/GITHUB_TOKEN." }),
    ]),
    ...asked({
      name: "ask-record",
      steps: alone(),
      actions: {
        "ask-record.question": (page) => page.getByRole("group", { name: "Questions" }),
        "ask-record.secret": (page) =>
          messages(page)
            .locator("div", { hasText: /^Got ?GitHub token ?GITHUB_TOKEN$/ })
            .last(),
      },
    }),
  },
  { ...working([going(question())]), ...asked({ name: "ask-record-question-waiting" }) },
  {
    ...done([question({ text: "How long may the longest wait be?: 30 s\nShould waking the machine start over?: Unanswered" })]),
    ...asked({ name: "ask-record-question-missing" }),
  },
  { ...done([question({ text: "The user did not answer. Continue with your best judgment." })]), ...asked({ name: "ask-record-question-skipped" }) },
  { ...working([going(secret("waiting", 40))]), ...asked({ name: "ask-record-secret-waiting" }) },
  {
    ...done([
      secret("declined", 40, { outcome: "error", text: "The owner declined to share GitHub token." }),
      secret("none", 44, { outcome: "error", text: "The owner gave no value." }),
    ]),
    ...asked({ name: "ask-record-secret-ended", doc: "One dismissed, and one that was not saved.", steps: unfolded() }),
  },

  // Subagent row
  {
    ...working(DELEGATED, {
      children: KIDS,
      records: [
        {
          id: "ask_docs",
          app: "claude",
          state: "blocked",
          kind: "permission",
          chat: "chat_docs",
          title: "Edit server/README.md?",
          actions: [
            { id: "allow", label: "Allow" },
            { id: "deny", label: "Deny" },
          ],
        },
      ],
    }),
    ...agents({ name: "subagent-row", height: 1140, actions: { "subagent.open": '[data-subagent-row="chat_audit"]' } }),
  },
  {
    ...done(
      KIDS.slice(0, 3).map((kid, index) => delegated(kid.id.slice(5), 20 + index, kid.title)),
      { children: KIDS.slice(0, 3).map((kid, index) => ({ ...kid, status: index === 2 ? "failed" : "completed", activity: undefined })) },
    ),
    ...agents({ name: "subagent-row-done" }),
  },
  {
    ...working([going(delegated("audit", 20, "Audit the socket")), going(delegated("windows", 21, "Check the code window", { child: undefined }))]),
    ...agents({ name: "subagent-row-starting", doc: "The second agent has no chat yet, so it can't be opened." }),
  },
  {
    ...done(
      [
        call("send", 30, "send", "delegate", { chat: "chat_audit", title: "Audit the socket" }, { child: "chat_audit", text: "Look at live.ts too." }),
        call(
          "see",
          34,
          "read_agent",
          "delegate",
          { chat: "chat_audit", title: "Audit the socket" },
          {
            child: "chat_audit",
            text: "The socket is the only place that reconnects. live.ts opens its feeds again once the socket is back, and never on its own.",
          },
        ),
        call("halt", 38, "stop", "delegate", { chat: "chat_windows", title: "Check the code window" }, { child: "chat_windows", text: "" }),
      ],
      { children: [child("audit", "Audit the socket", 3), child("windows", "Check the code window", 3, { status: "stopped" })] },
    ),
    ...agents({
      name: "subagent-line",
      doc: "Messages, transcript reads and stops. Clicking the verb opens the result too.",
      steps: async (page) => {
        await unfolded()(page);
        await button("Show result")(page).last().click();
        await settle(page);
      },
      actions: {
        "subagent.line-open": (page) => messages(page).getByRole("button", { name: "Audit the socket" }),
        "subagent.line-toggle": (page) => messages(page).getByRole("button", { name: "Show result" }).last(),
      },
    }),
  },

  // Agent preview card
  {
    ...thread({
      turns: [turn("retry", 16, PROMPT, "[Audit the socket](agent:chat_audit) found no other place that reconnects.")],
      steps: STEPS,
      children: [child("audit", "Audit the socket", 9)],
    }),
    surface: "desktop-chat/Agent preview card",
    name: "agent-preview",
    steps: async (page) => {
      await messages(page).getByRole("link", { name: "Audit the socket" }).hover();
      await settle(page, 900);
    },
    actions: { "agent-preview.card": (page) => page.locator('[data-slot="preview-card-content"], [data-slot="preview-card"]').last() },
  },
  {
    ...thread({
      turns: [turn("retry", 16, PROMPT, "[Audit the socket](agent:chat_audit) found no other place that reconnects.")],
      steps: STEPS,
      children: [child("audit", "Audit the socket", 9)],
    }),
    surface: "desktop-chat/Reply",
    name: "reply-agent-link",
    doc: "After 400 ms the agent's card opens.",
    steps: async (page) => {
      await messages(page).getByRole("link", { name: "Audit the socket" }).hover();
      await settle(page, 900);
    },
    actions: { "reply.agent-link-hover": (page) => messages(page).getByRole("link", { name: "Audit the socket" }) },
  },
  {
    ...thread({
      turns: [turn("retry", 16, PROMPT, "[Audit the socket](agent:chat_audit) found no other place that reconnects.")],
      steps: STEPS,
      children: [child("audit", "Audit the socket", 9, { model: undefined })],
      watch: { "models.watch": { ...MODELS, default: {} } },
    }),
    surface: "desktop-chat/Agent preview card",
    name: "agent-preview-no-model",
    doc: "An agent with no model of its own shows the default one. The line goes when there is none.",
    steps: async (page) => {
      await messages(page).getByRole("link", { name: "Audit the socket" }).hover();
      await settle(page, 900);
    },
  },
  {
    ...thread({
      turns: [turn("retry", 16, PROMPT, "[Audit the socket](agent:chat_audit) found no other place that reconnects.")],
      steps: STEPS,
      children: [child("audit", "Audit the socket", 9, { folder: undefined })],
    }),
    surface: "desktop-chat/Agent preview card",
    name: "agent-preview-no-folder",
    doc: "An agent the chat doesn't know has no card.",
    steps: async (page) => {
      await messages(page).getByRole("link", { name: "Audit the socket" }).hover();
      await settle(page, 900);
    },
  },
];
