import {
  attachments,
  BACKOFF,
  button,
  chat,
  CHART_PNG,
  child,
  image,
  messages,
  NYTE,
  open,
  PROMPT,
  REPLY,
  RUNNING,
  SKILLS,
  SOCKET,
  STEPS,
  thread,
  turn,
} from "../samples/chat.mjs";

const reply = (scene) => ({ surface: "desktop-chat/Reply", ...scene });
const answer = (markdown, rest) => [turn("retry", 16, PROMPT, markdown, rest)];
const answered = (page) => page.getByTestId("turn-answer").last();
const link = (name) => (page) => answered(page).getByRole("link", { name });
const copyable = (page) => page.context().grantPermissions(["clipboard-read", "clipboard-write"]);

const AUDIT = child("audit", "Audit the socket", 9, { activity: undefined });

const FULL = `The socket now waits before it tries again. See the [timing table](#timing), or [\`backoff.ts:12-20\`](packages/sdk/src/connect/backoff.ts#L12-L20) for the code.

[Audit the socket](agent:chat_audit) found no other place that reconnects. The numbers follow [AWS's note on jitter](https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/).

\`\`\`ts
export function wait(tries: number): number {
  const base = Math.min(250 * 2 ** tries, 30_000);
  return base * (0.75 + Math.random() / 4);
}
\`\`\`

| Try | Wait | Total |
| --- | ---: | ---: |
| 1 | 250 ms | 250 ms |
| 2 | 500 ms | 750 ms |
| 5 | 4 s | 7.75 s |
| 8 | 30 s | 61 s |

> Waking the machine resets the count.`;

const DIAGRAM = `Waking the machine starts over at the first wait.

\`\`\`mermaid
flowchart LR
  A[Open] -->|closes| B[Wait]
  B -->|timer| C[Connect]
  C -->|fails| B
  C -->|answers| A
\`\`\``;

const user = (scene) => ({ surface: "desktop-chat/User message", ...scene });
const LOG = Array.from(
  { length: 14 },
  (_, line) => `12:00:${String(line).padStart(2, "0")} handshake refused, retrying at once (try ${String(line + 1)})`,
).join("\n");
const FILE = `@file://${BACKOFF}`;
const SKILL = `[$canvas](${SKILLS[0].path})`;
const bubble = (page) => page.getByTestId("turn-user").first();

const editor = (scene) => ({ surface: "desktop-chat/Message editor", ...scene });
const edited = (page) => messages(page).getByRole("form", { name: "Message" });
const inEditor = (name) => (page) => edited(page).getByRole("button", { name, exact: true });
const beginEdit = (page) => bubble(page).click({ position: { x: 300, y: 10 } });

const failure = (scene) => ({ surface: "desktop-chat/Run failure", ...scene });
const failed = (kind, error, rest) => ({
  ...thread({ turns: [open("retry", 6, PROMPT)], steps: STEPS.slice(0, 3), run: { status: "failed", failure: kind, error, ...rest } }),
});

const files = (count) =>
  [
    [SOCKET, 9, 4],
    [BACKOFF, 38, 0],
    [`${NYTE}/packages/sdk/src/connect/backoff.test.ts`, 44, 0],
    [`${NYTE}/packages/sdk/src/connect/live.ts`, 6, 11],
    [`${NYTE}/apps/desktop/src/renderer/shell/code-window.tsx`, 3, 3],
    [`${NYTE}/README.md`, 4, 0],
    [`${NYTE}/server/cli/main.go`, 12, 2],
  ]
    .slice(0, count)
    .map(([path, added, removed]) => ({ path: path.slice(NYTE.length + 1), added, removed }));
const card = (scene) => ({ surface: "desktop-chat/Files changed card", ...scene });
const changes = (count, more) => ({ changes: { files: files(count), more, added: 90, removed: 18 } });

const report = (scene) => ({ surface: "desktop-chat/Report line", ...scene });
const REPORTS = [
  child("audit", "Audit the socket", 9),
  child("windows", "Check the code window", 7, { status: "failed" }),
  child("docs", "Update the server notes", 6, { status: "stopped" }),
];

export default [
  // Reply
  {
    ...thread({ turns: answer(FULL), steps: STEPS, children: [AUDIT] }),
    ...reply({
      name: "reply",
      height: 960,
      doc: "Copies as Markdown. Images in a reply are drawn as their alt text.",
      steps: async (page) => page.evaluate(() => document.querySelector('[aria-label="Messages"]').scrollTo(0, 1e6)),
      actions: {
        "reply.copy": button("Copy reply"),
        "reply.fork": button("Fork chat from here"),
        "reply.file-link": link(/backoff\.ts/),
        "reply.web-link": link("AWS's note on jitter"),
        "reply.anchor-link": link("timing table"),
        "reply.agent-link": link("Audit the socket"),
        "reply.table-resize": '[data-slot="table-resizer"]',
        "reply.table-fit": null,
      },
    }),
  },
  {
    ...thread({ turns: answer(REPLY), steps: STEPS }),
    ...reply({
      name: "reply-copied",
      steps: async (page) => {
        await copyable(page);
        await button("Copy reply")(page).click();
        await page.mouse.move(700, 600);
        await button("Copy reply")(page).hover();
        await page.waitForTimeout(900);
      },
    }),
  },
  {
    ...thread({ turns: answer(REPLY), steps: STEPS }),
    ...reply({
      name: "reply-time",
      steps: async (page) => {
        await answered(page).locator("time").hover();
        await page.waitForTimeout(900);
      },
      actions: { "reply.time": (page) => answered(page).locator("time") },
    }),
  },
  {
    ...thread({
      turns: [open("retry", 1, PROMPT)],
      steps: STEPS,
      run: RUNNING,
      live: [{ id: "say", kind: "text", text: "The socket now waits 250 ms, then doubles up to 30 s, with jitter. Waking the" }],
    }),
    ...reply({
      name: "reply-streaming",
      doc: "Words fade in as they arrive. The row of actions comes when the turn ends.",
      steps: (page) => page.waitForTimeout(800),
    }),
  },
  {
    ...thread({ turns: answer(FULL), steps: STEPS, children: [AUDIT] }),
    ...reply({
      name: "reply-code-block",
      height: 960,
      doc: "The button is drawn while the pointer is over the block.",
      steps: async (page) => {
        await answered(page).locator("pre").first().hover();
        await page.waitForTimeout(400);
      },
      actions: { "reply.copy-code": button("Copy ts code block") },
    }),
  },
  {
    ...thread({ turns: answer(DIAGRAM) }),
    ...reply({ name: "reply-diagram", steps: (page) => page.waitForTimeout(1500), actions: { "reply.diagram-source": button("Show Source") } }),
  },
  {
    ...thread({ turns: answer(DIAGRAM) }),
    ...reply({
      name: "reply-diagram-source",
      steps: async (page) => {
        await button("Show Source")(page).click();
        await page.waitForTimeout(600);
      },
    }),
  },
  {
    ...thread({ turns: answer(DIAGRAM) }),
    ...reply({ name: "reply-diagram-loading", serve: (request) => (/mermaid/u.test(request.url()) ? null : undefined) }),
  },
  {
    ...thread({ turns: answer("```mermaid\ngantt\n  title Reconnects\n  section Wait\n  250 ms :a1, 0, 1s\n```") }),
    ...reply({ name: "reply-diagram-failed", doc: "A diagram that can't be drawn is a code block.", steps: (page) => page.waitForTimeout(1500) }),
  },

  // User message
  {
    ...thread({
      turns: [
        turn("retry", 16, `${PROMPT} Start from ${FILE}#L12-20 and use ${SKILL} for a chart. The issue is https://github.com/nyte-ai/nyte/issues/412`, REPLY, {
          files: [image("reconnects.png"), image("sidebar-right.png")],
        }),
      ],
    }),
    ...user({
      name: "user-message",
      serve: attachments,
      doc: "A click anywhere else on the message edits it. Its Edit Message button is for the keyboard and screen readers only.",
      actions: {
        "user-message.edit": bubble,
        "user-message.edit-key": null,
        "user-message.image": button("Preview reconnects.png"),
        "user-message.chip": (page) => bubble(page).getByRole("button", { name: /backoff\.ts/ }),
        "user-message.url": (page) => bubble(page).getByRole("link"),
      },
    }),
  },
  {
    ...thread({ turns: [turn("retry", 16, `Reconnects hammer the server after sleep.\n${LOG}`, REPLY)] }),
    ...user({ name: "user-message-collapsed", doc: "The fade is the only sign of more text. Opening the editor shows all of it." }),
  },
  {
    ...thread({
      turns: [open("retry", 1, PROMPT)],
      steps: STEPS.slice(0, 3),
      run: RUNNING,
      inbox: [{ id: "entry_steer", delivery: "steer", text: `Keep this log in mind:\n${LOG}` }],
    }),
    ...user({
      name: "user-message-pending",
      doc: "Its title reads Lands at the next response. It can't be edited.",
      actions: { "user-message.show-more": button("Show More") },
    }),
  },
  {
    ...thread({
      turns: [open("retry", 1, PROMPT)],
      steps: STEPS.slice(0, 3),
      run: RUNNING,
      inbox: [{ id: "entry_steer", delivery: "steer", text: `Keep this log in mind:\n${LOG}` }],
    }),
    ...user({
      name: "user-message-pending-open",
      steps: async (page) => {
        await button("Show More")(page).click();
        await page.waitForTimeout(400);
      },
    }),
  },

  // Message editor
  {
    ...thread({ turns: [turn("retry", 16, PROMPT, REPLY, { files: [image("reconnects.png")] })], steps: STEPS }),
    ...editor({
      name: "message-editor",
      serve: attachments,
      doc: "Nothing has changed yet, so a click outside closes it.",
      steps: async (page) => {
        await beginEdit(page);
        await page.waitForTimeout(300);
      },
      actions: {
        "message-editor.field": (page) => edited(page).getByRole("combobox"),
        "message-editor.send": inEditor("Send Message"),
        "message-editor.cancel": null,
        "message-editor.click-away": null,
        "message-editor.remove-kept-file": inEditor("Remove reconnects.png"),
        "message-editor.add": inEditor("Add to Message"),
        "message-editor.model": (page) => edited(page).getByRole("button", { name: /Opus/ }),
      },
    }),
  },
  {
    ...thread({ steps: STEPS }),
    ...editor({
      name: "message-editor-saving",
      steps: async (page) => {
        await beginEdit(page);
        await page.keyboard.type(" Cap it at 10 s.");
        await page.keyboard.press("Enter");
      },
    }),
  },
  {
    ...thread({ steps: STEPS }),
    ...editor({
      name: "message-editor-empty",
      doc: 'Send is off for an empty edit, so the error "A message cannot be empty." never shows.',
      steps: async (page) => {
        await beginEdit(page);
        await page.keyboard.press("Meta+A");
        await page.keyboard.press("Backspace");
      },
    }),
  },
  {
    ...thread({ steps: STEPS, call: { "chats.edit": { error: "The chat is still running. Stop it, then edit the message." } } }),
    ...editor({
      name: "message-editor-save-error",
      doc: "One line above the field, with all of it in a tooltip.",
      steps: async (page) => {
        await beginEdit(page);
        await page.keyboard.type(" Cap it at 10 s.");
        await page.keyboard.press("Enter");
      },
    }),
  },

  {
    ...thread({ steps: STEPS }),
    ...editor({
      name: "message-editor-attachment-error",
      serve: (request) =>
        request.method() === "PUT"
          ? { status: 507, contentType: "application/json", body: JSON.stringify({ message: "The disk is full." }) }
          : attachments(request),
      steps: async (page) => {
        await beginEdit(page);
        await edited(page)
          .locator('input[type="file"]')
          .setInputFiles([{ name: "reconnects.png", mimeType: "image/png", buffer: CHART_PNG }]);
        await page.waitForTimeout(600);
      },
    }),
  },

  // Run failure
  {
    ...failed("quota", "Quota exceeded", { resets_at: "2026-01-01T14:40:00Z" }),
    ...failure({
      name: "failure-quota",
      doc: "No failure offers to run again.",
      actions: { "failure.switch-model": (page) => messages(page).getByRole("button", { name: /Opus/ }) },
    }),
  },
  { ...failed("context_window", "prompt is too long"), ...failure({ name: "failure-context-window", actions: { "failure.compact": button("Compact Chat") } }) },
  { ...failed("context_window", "prompt is too long"), ...failure({ name: "failure-compacting", steps: (page) => button("Compact Chat")(page).click() }) },
  { ...failed("auth", "invalid x-api-key"), ...failure({ name: "failure-auth", actions: { "failure.sign-in": button("Sign In Again") } }) },
  { ...failed("rate_limit", "429"), ...failure({ name: "failure-rate-limit" }) },
  { ...failed("overloaded", "529"), ...failure({ name: "failure-overloaded" }) },
  { ...failed("network", "ECONNRESET"), ...failure({ name: "failure-network" }) },
  {
    ...failed(
      "provider",
      "messages.3: tool_use ids were found without tool_result blocks immediately after: toolu_01. Each tool_use block must have a corresponding tool_result block in the next message.",
    ),
    ...failure({ name: "failure-other" }),
  },
  { ...thread({ turns: [open("retry", 6, PROMPT)], steps: STEPS.slice(0, 3), run: { status: "stopped" } }), ...failure({ name: "failure-stopped" }) },

  // Files changed card
  {
    ...thread({ steps: STEPS, run: changes(7) }),
    ...card({
      name: "files-changed",
      actions: {
        "files-changed.review": (page) => messages(page).getByRole("button", { name: "Review" }),
        "files-changed.open-file": button("Open packages/sdk/src/connect/socket.ts in Changes"),
        "files-changed.show-more": button("Show 3 more"),
      },
    }),
  },
  {
    ...thread({ steps: STEPS, run: changes(7, 5) }),
    ...card({
      name: "files-changed-all",
      height: 860,
      doc: "Nothing collapses the list again. The last line can't be clicked.",
      steps: (page) => button(/Show \d+ more/)(page).click(),
    }),
  },
  { ...thread({ steps: STEPS, run: changes(1) }), ...card({ name: "files-changed-one" }) },
  {
    ...thread({ row: chat("retry", "Fix reconnect backoff", 14, { folder: undefined }), steps: STEPS, run: changes(3) }),
    ...card({ name: "files-changed-read-only", doc: "A chat with no folder has no Review, and its rows are off." }),
  },

  // Report line
  {
    ...thread({
      turns: [
        turn("retry", 16, PROMPT, "Three agents are on it. I will put their findings together."),
        turn("r1", 12, "No other place reconnects.", "The socket is the only place that reconnects.", { from: "chat_audit", end: "completed" }),
        turn("r2", 10, "", "The code window check failed, so I read it myself. It shares the socket.", { from: "chat_windows", end: "failed" }),
        turn("r3", 9, "", "I left the server notes alone, since you stopped that agent.", { from: "chat_docs", end: "stopped" }),
        turn("r4", 8, "ok", "The build passes.", { job: { id: "term_1", command: "pnpm --dir packages/sdk build" }, end: "completed" }),
        turn("r5", 5, "30 s", "Noted. 30 s stays the longest wait.", { answers: { question: "What is the longest wait?" } }),
      ],
      children: REPORTS,
    }),
    ...report({
      name: "report-line",
      height: 1000,
      actions: { "report.open-agent": (page) => messages(page).getByRole("button", { name: "Audit the socket" }) },
    }),
  },
  {
    ...thread({
      turns: [open("retry", 1, PROMPT)],
      steps: STEPS.slice(0, 3),
      run: RUNNING,
      children: REPORTS,
      inbox: [
        { id: "entry_r1", delivery: "steer", text: "No other place reconnects.", from: "chat_audit", end: "completed" },
        { id: "entry_r2", delivery: "steer", text: "", job: { id: "term_1", command: "pnpm --dir packages/sdk build" }, end: "failed" },
      ],
    }),
    ...report({ name: "report-line-waiting" }),
  },
  {
    ...thread({
      steps: STEPS,
      run: { status: "stopped" },
      header: { held: true },
      children: REPORTS,
      inbox: [{ id: "entry_r1", delivery: "steer", text: "No other place reconnects.", from: "chat_audit", end: "completed" }],
    }),
    ...report({ name: "report-line-held" }),
  },
];
