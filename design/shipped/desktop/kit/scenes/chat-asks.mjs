import { at, AWAY, button, child, deny, field, image, NYTE, open, prints, PROMPT, RETRY_ROW, RUNNING, STEPS, thread } from "../samples/chat.mjs";

const settle = (page, ms = 400) => page.waitForTimeout(ms);
const going = (rest) => thread({ turns: [open("retry", 1, PROMPT)], steps: STEPS.slice(0, 3), run: RUNNING, ...rest });
const blocked = (id, kind, rest) => ({ id, app: "claude", state: "blocked", kind, chat: RETRY_ROW.id, ...rest });
const AUDIT = child("audit", "Audit the socket", 3, { status: "running" });
const card = (page) => page.getByTestId("activity-card");
const inCard = (name) => (page) => card(page).getByRole("button", { name, exact: typeof name === "string" });
const asker = (page) => card(page).getByRole("button", { name: /Open Audit the socket chat/ });

const question = (scene) => ({ surface: "desktop-chat/Question card", ...scene });
const WAIT = {
  header: "Longest wait",
  question: "How long may the longest wait be?",
  options: [
    { label: "30 s", description: "Quiet on a sleeping server" },
    { label: "10 s", description: "Back sooner, three times the tries" },
    { label: "60 s" },
  ],
};
const WHERE = {
  header: "Windows",
  question: "Which windows should start over when the machine wakes?",
  multiple: true,
  options: [{ label: "Main window" }, { label: "Code window" }, { label: "Settings" }],
};
const NAME = { header: "Name", question: "What should the setting be called?" };
const several = (rest) => going({ records: [blocked("ask_1", "question", { title: "Reconnects", questions: [WAIT, WHERE, NAME], ...rest })] });
const single = (rest) => going({ records: [blocked("ask_1", "question", { title: "Longest wait", questions: [WAIT], ...rest })] });
const choose = (label) => (page) => card(page).getByText(label, { exact: true }).click();

const approval = (scene) => ({ surface: "desktop-chat/Approval card", ...scene });
const PUSH = blocked("ask_2", "permission", {
  title: "Push to origin/main?",
  msg: "git push origin main",
  actions: [
    { id: "allow", label: "Allow Once" },
    { id: "always", label: "Always Allow" },
    { id: "deny", label: "Deny" },
  ],
});

const secret = (scene) => ({ surface: "desktop-chat/Secret card", ...scene });
const TOKEN = blocked("ask_3", "secret", {
  title: "GitHub token",
  msg: "To open the pull request. It needs the repo scope.",
  url: "https://github.com/settings/tokens",
  actions: [{ id: "decline", label: "Decline" }],
});

const queue = (scene) => ({ surface: "desktop-chat/Queued messages", ...scene });
const queued = (id, text, rest) => ({ id: `entry_${id}`, delivery: "queue", text, ...rest });
const THREE = [
  queued("q1", "Then update the server notes."),
  queued("q2", "Run the whole suite, not only the connect tests."),
  queued("q3", "Open a pull request when it is green."),
];
const row = (text) => (page) => page.getByRole("list", { name: "Queued messages" }).getByRole("listitem").filter({ hasText: text });
const inRow = (text, name) => (page) => row(text)(page).getByRole("button", { name, exact: true });
const MIDDLE = "Run the whole suite";

const agents = (scene) => ({ surface: "desktop-chat/Agents tray", ...scene });
const KIDS = [
  child("audit", "Audit the socket", 2, { status: "running" }),
  child("windows", "Check the code window", 2, { status: "running" }),
  child("types", "Check the types", 3, { status: "completed", unread: true }),
  child("lint", "Lint the package", 3, { status: "failed" }),
  child("log", "Read the server log", 4, { status: "stopped" }),
];
const pill = (name) => (page) => page.locator('[data-slot="pills"]').getByRole("button", { name, exact: false }).first();
const openTray = (name) => async (page) => {
  await pill(name)(page).click();
  await settle(page, 600);
};

const terminals = (scene) => ({ surface: "desktop-chat/Terminals tray", ...scene });
const STARTED = Date.parse(at(20)) / 1000;
const job = (id, command, state, rest) => ({
  id: `term_${id}`,
  app: "job",
  chat: RETRY_ROW.id,
  state,
  title: command,
  actions: state === "working" ? [{ id: "stop", label: "Stop" }] : [],
  ...rest,
});
const terminal = (id, command, rest) => ({
  id: `term_${id}`,
  folder: NYTE,
  command,
  chat: RETRY_ROW.id,
  columns: 120,
  rows: 40,
  pid: 4120,
  busy: true,
  epoch: 1,
  started_at: STARTED,
  ...rest,
});
const JOBS = [
  job("dev", "pnpm --dir server dev", "working"),
  job("log", "tail -f ~/.nyte/server.log", "working"),
  job("test", "pnpm --dir packages/sdk test", "done", { msg: "Exited with code 0." }),
  job("check", "pnpm check", "error", { msg: "Exited with code 1." }),
];
const TERMINALS = [
  terminal("dev", "pnpm --dir server dev"),
  terminal("log", "tail -f ~/.nyte/server.log"),
  terminal("test", "pnpm --dir packages/sdk test", { busy: false, exit: { code: 0 } }),
  terminal("check", "pnpm check", { busy: false, exit: { code: 1 } }),
];
const jobs = (rest) => going({ records: JOBS, watch: { "terminals.watch": { cursor: "1", terminals: TERMINALS } }, ...rest });

const output = (scene) => ({ surface: "desktop-chat/Job output", ...scene });
const LOG = Array.from(
  { length: 40 },
  (_, line) => `12:00:${String(line).padStart(2, "0")} client 7f3a waiting ${String(Math.min(30_000, 250 * 2 ** (line % 9)))} ms\r\n`,
).join("");
/** In a chat with no folder, a job opens in the tray and not in the workbench. */
const homeless = (rest) =>
  jobs({ row: { ...RETRY_ROW, folder: undefined }, call: { "terminals.connect": { ticket: "AAAAAAAAAAAAAAAAAAAAAA", expires: at(9000) } }, ...rest });
const openJob = (command) => async (page) => {
  await openTray("Terminals")(page);
  await button(`Open ${command}`)(page).click();
  await settle(page, 700);
};
const DEV = "pnpm --dir server dev";

export default [
  // Question card
  {
    ...several({}),
    ...question({
      name: "question-card",
      steps: async (page) => {
        await choose("30 s")(page);
        await inCard("Next")(page).click();
        await choose("Main window")(page);
        await settle(page);
      },
      doc: "The number keys pick a choice, though no number is drawn. Command and Enter goes on, but not from a choice of the last question.",
      actions: {
        "question.choose": (page) => card(page).locator("label").filter({ hasText: "Main window" }),
        "question.jump": inCard("Name, question 3"),
        "question.collapse": inCard("Hide choices"),
        "question.back": inCard("Back"),
        "question.next": inCard("Next"),
        "question.dismiss": inCard("Dismiss"),
        "question.own-words": field,
        "question.choose-key": null,
        "question.enter-key": null,
        "question.focus-key": null,
        "question.submit-key": null,
        "question.dismiss-key": null,
      },
    }),
  },
  {
    ...single({}),
    ...question({
      name: "question-card-single",
      steps: async (page) => {
        await choose("30 s")(page);
        await settle(page);
      },
      actions: { "question.submit": inCard("Submit") },
    }),
  },
  { ...single({}), ...question({ name: "question-card-incomplete", doc: "Submit is off, with the reason Choose or type an answer first." }) },
  {
    ...several({}),
    ...question({
      name: "question-card-no-options",
      doc: "A question with no choices is answered in the composer.",
      steps: async (page) => {
        await inCard("Name, question 3")(page).click();
        await settle(page);
      },
    }),
  },
  {
    ...single({}),
    ...question({
      name: "question-card-collapsed",
      steps: async (page) => {
        await inCard("Hide choices")(page).click();
        await settle(page);
      },
    }),
  },
  {
    ...going({ children: [AUDIT], records: [blocked("ask_1", "question", { title: "Longest wait", questions: [WAIT], chat: AUDIT.id, late: true })] }),
    ...question({ name: "question-card-late", doc: "Asked by an agent that went on without the answer.", actions: { "question.open-asker": asker } }),
  },
  {
    ...single({}),
    ...question({
      name: "question-card-sending",
      steps: async (page) => {
        await choose("30 s")(page);
        await inCard("Submit")(page).click();
        await settle(page);
      },
    }),
  },
  {
    ...going({ records: [blocked("ask_1", "question", { title: "Longest wait", questions: [WAIT] })], call: { "activity.act": {} } }),
    ...question({
      name: "question-card-sent",
      steps: async (page) => {
        await choose("30 s")(page);
        await inCard("Submit")(page).click();
        await settle(page);
      },
    }),
  },
  {
    ...going({
      records: [blocked("ask_1", "question", { title: "Longest wait", questions: [WAIT] })],
      call: { "activity.act": { error: "The run ended before the answer arrived." } },
    }),
    ...question({
      name: "question-card-error",
      steps: async (page) => {
        await choose("30 s")(page);
        await inCard("Submit")(page).click();
        await settle(page);
      },
    }),
  },
  {
    ...going({ records: [blocked("ask_1", "question", { title: "Longest wait", questions: [WAIT] })], state: AWAY.state }),
    ...question({ name: "question-card-offline" }),
  },

  // Approval card
  {
    ...going({ records: [PUSH] }),
    ...approval({
      name: "approval-card",
      doc: "It takes the focus. The labels come from whoever asks.",
      actions: { "approval.act": inCard("Allow Once"), "approval.deny-key": null, "approval.move": null },
    }),
  },
  {
    ...going({ children: [AUDIT], records: [{ ...PUSH, chat: AUDIT.id }] }),
    ...approval({ name: "approval-card-from-agent", actions: { "approval.open-asker": asker } }),
  },
  {
    ...going({
      records: [
        blocked("ask_2", "auth", {
          msg: "Linear needs you to sign in again.",
          actions: [
            { id: "sign-in", label: "Sign In" },
            { id: "skip", label: "Skip" },
          ],
        }),
      ],
    }),
    ...approval({ name: "approval-card-auth" }),
  },
  {
    ...going({ records: [blocked("ask_2", undefined, { actions: [{ id: "continue", label: "Continue" }] })] }),
    ...approval({ name: "approval-card-other", doc: "With no title and no kind." }),
  },
  {
    ...going({ records: [blocked("ask_2", "auth", { title: "Enter the code Linear sent you" })] }),
    ...approval({
      name: "approval-card-text",
      steps: async (page) => {
        await card(page).getByRole("textbox").fill("408 221");
        await settle(page);
      },
      actions: { "approval.text": (page) => card(page).getByRole("textbox"), "approval.send": inCard("Send") },
    }),
  },
  {
    ...going({ records: [PUSH] }),
    ...approval({
      name: "approval-card-sending",
      steps: async (page) => {
        await inCard("Allow Once")(page).click();
        await settle(page);
      },
    }),
  },
  {
    ...going({ records: [PUSH], call: { "activity.act": { error: "The run ended before the answer arrived." } } }),
    ...approval({
      name: "approval-card-error",
      steps: async (page) => {
        await inCard("Allow Once")(page).click();
        await settle(page);
      },
    }),
  },
  { ...going({ records: [PUSH], state: AWAY.state }), ...approval({ name: "approval-card-offline" }) },

  // Secret card
  {
    ...going({ children: [AUDIT], records: [{ ...TOKEN, chat: AUDIT.id }] }),
    ...secret({
      name: "secret-card",
      actions: {
        "secret.field": (page) => card(page).getByTestId("activity-text-input"),
        "secret.reveal": inCard("Show GitHub token"),
        "secret.open-page": (page) => card(page).getByRole("link", { name: "Open github.com" }),
        "secret.lifetime": (page) => card(page).getByRole("combobox", { name: "Delete after" }),
        "secret.save": inCard("Save"),
        "secret.decline": inCard("Decline"),
        "secret.open-asker": asker,
        "secret.save-key": null,
      },
    }),
  },
  {
    ...going({ records: [TOKEN] }),
    ...secret({
      name: "secret-card-lifetime",
      steps: async (page) => {
        await card(page).getByRole("combobox", { name: "Delete after" }).click();
        await settle(page);
      },
    }),
  },
  {
    ...going({ records: [TOKEN] }),
    ...secret({
      name: "secret-card-never-delete",
      steps: async (page) => {
        await card(page).getByRole("combobox", { name: "Delete after" }).click();
        await page.getByRole("option", { name: "Never delete" }).click();
        await settle(page);
      },
    }),
  },
  {
    ...going({ records: [TOKEN] }),
    ...secret({
      name: "secret-card-missing",
      steps: async (page) => {
        await inCard("Save")(page).click();
        await settle(page);
      },
    }),
  },
  {
    ...going({ records: [TOKEN] }),
    ...secret({
      name: "secret-card-revealed",
      doc: "The button keeps its label while the value shows.",
      steps: async (page) => {
        await card(page).getByTestId("activity-text-input").fill("ghp_sample0000000000");
        await inCard("Show GitHub token")(page).click();
        await settle(page);
      },
    }),
  },
  {
    ...going({ records: [TOKEN] }),
    ...secret({
      name: "secret-card-saving",
      steps: async (page) => {
        await card(page).getByTestId("activity-text-input").fill("ghp_sample0000000000");
        await inCard("Save")(page).click();
        await settle(page);
      },
    }),
  },
  {
    ...going({ records: [TOKEN] }),
    ...secret({
      name: "secret-card-declining",
      steps: async (page) => {
        await inCard("Decline")(page).click();
        await settle(page);
      },
    }),
  },
  {
    ...going({ records: [TOKEN], call: { "activity.act": { error: "The disk is full." } } }),
    ...secret({
      name: "secret-card-error",
      steps: async (page) => {
        await card(page).getByTestId("activity-text-input").fill("ghp_sample0000000000");
        await inCard("Save")(page).click();
        await settle(page);
      },
    }),
  },
  { ...going({ records: [TOKEN], state: AWAY.state }), ...secret({ name: "secret-card-offline" }) },

  // Queued messages
  {
    ...going({ inbox: THREE }),
    ...queue({
      name: "queued",
      doc: "A row's actions are drawn while the pointer or the focus is on it.",
      steps: async (page) => {
        await row(MIDDLE)(page).hover();
        await settle(page);
      },
      actions: {
        "queued.edit": inRow(MIDDLE, "Edit Queued Message"),
        "queued.steer": inRow(MIDDLE, "Steer"),
        "queued.move-up": inRow(MIDDLE, "Move Up"),
        "queued.move-down": inRow(MIDDLE, "Move Down"),
        "queued.remove": inRow(MIDDLE, "Remove Queued Message"),
        "queued.edit-key": null,
        "queued.steer-key": null,
        "queued.move-key": null,
        "queued.remove-key": null,
        "queued.focus": null,
        "queued.return": null,
      },
    }),
  },
  {
    ...thread({ steps: STEPS, run: { status: "stopped" }, header: { held: true }, inbox: THREE.slice(0, 2) }),
    ...queue({
      name: "queued-held",
      doc: "After a stop, one Send Now delivers all of them.",
      steps: async (page) => {
        await row("Then update")(page).hover();
        await settle(page);
      },
      actions: { "queued.send-now": inRow("Then update", "Send Now") },
    }),
  },
  { ...going({ inbox: THREE.slice(0, 1) }), ...queue({ name: "queued-one" }) },
  {
    ...going({ inbox: THREE.slice(0, 2), change: { waiting: 6 } }),
    ...queue({ name: "queued-more", doc: "The chat sends the first of them. The rest are a count." }),
  },
  {
    ...going({
      inbox: [
        queued("q1", "", { files: [image("reconnects.png"), image("sidebar-right.png")] }),
        queued("q2", "", { files: [{ path: "notes.pdf", name: "wake-notes.pdf", mime: "application/pdf", size: 88_000 }] }),
      ],
    }),
    ...queue({ name: "queued-files-only" }),
  },
  {
    ...going({ inbox: THREE }),
    ...queue({
      name: "queued-sending",
      steps: async (page) => {
        await row("Then update")(page).hover();
        await inRow("Then update", "Steer")(page).click();
        await page.mouse.move(700, 200);
        await settle(page);
      },
    }),
  },
  {
    ...going({ inbox: THREE }),
    ...queue({
      name: "queued-cancelling",
      steps: async (page) => {
        await row(MIDDLE)(page).hover();
        await inRow(MIDDLE, "Remove Queued Message")(page).click();
        await page.mouse.move(700, 200);
        await settle(page);
      },
    }),
  },
  {
    ...going({ inbox: THREE }),
    ...queue({
      name: "queued-moving",
      doc: "The row has no actions until the server has moved it.",
      steps: async (page) => {
        await row(MIDDLE)(page).hover();
        await inRow(MIDDLE, "Move Up")(page).click();
        await settle(page);
      },
    }),
  },
  {
    ...going({ inbox: THREE, call: { "inbox.edit": { error: "The run ended." } } }),
    ...queue({
      name: "queued-failed",
      doc: "A failed row keeps its actions.",
      steps: async (page) => {
        await row("Then update")(page).hover();
        await inRow("Then update", "Steer")(page).click();
        await page.mouse.move(700, 200);
        await settle(page);
      },
    }),
  },
  {
    ...going({ inbox: THREE }),
    ...queue({
      name: "queued-editing",
      doc: "The other rows can't be edited until this edit ends.",
      steps: async (page) => {
        await row("Then update")(page).hover();
        await inRow("Then update", "Edit Queued Message")(page).click();
        await row(MIDDLE)(page).hover();
        await settle(page);
      },
    }),
  },

  // Agents tray
  {
    ...going({ children: KIDS }),
    ...agents({
      name: "agents-tray",
      steps: async (page) => {
        await openTray("Agents")(page);
        await button("Open Audit the socket")(page).hover();
        await settle(page);
      },
      actions: {
        "agents-tray.toggle": pill("Agents"),
        "agents-tray.open-agent": button("Open Audit the socket"),
        "agents-tray.stop": button("Stop Audit the socket"),
        "agents-tray.stop-all": (page) => page.getByRole("button", { name: "Stop All" }),
        "agents-tray.clear-all": (page) => page.getByRole("button", { name: "Clear All" }),
        "agents-tray.close": null,
      },
    }),
  },
  {
    ...going({ children: KIDS }),
    ...agents({
      name: "agents-tray-finished",
      steps: async (page) => {
        await openTray("Agents")(page);
        await button("Open Lint the package")(page).hover();
        await settle(page);
      },
      actions: { "agents-tray.clear": button("Clear Lint the package") },
    }),
  },
  {
    ...going({ children: KIDS }),
    ...agents({
      name: "agents-tray-armed",
      steps: async (page) => {
        await openTray("Agents")(page);
        await page.getByRole("button", { name: "Stop All" }).click();
        await settle(page, 600);
      },
      actions: { "agents-tray.stop-all-confirm": (page) => page.getByRole("button", { name: "Stop 2?" }), "agents-tray.stop-all-disarm": null },
    }),
  },
  {
    ...going({ children: KIDS, call: { "chats.read": undefined } }),
    ...agents({
      name: "agents-tray-stopping",
      steps: async (page) => {
        await openTray("Agents")(page);
        await button("Open Audit the socket")(page).hover();
        await button("Stop Audit the socket")(page).click();
        await settle(page);
      },
    }),
  },
  {
    ...going({ children: KIDS, call: { "chats.read": { error: "The server stopped answering." } } }),
    ...agents({
      name: "agents-tray-stop-failed",
      steps: async (page) => {
        await openTray("Agents")(page);
        await button("Open Audit the socket")(page).hover();
        await button("Stop Audit the socket")(page).click();
        await settle(page);
      },
    }),
  },
  {
    ...going({
      children: KIDS.slice(0, 1),
      records: [
        {
          id: "flow_1",
          app: "subagent",
          chat: RETRY_ROW.id,
          state: "working",
          title: "Review the change",
          msg: "3 of 5 steps",
          actions: [{ id: "stop", label: "Stop" }],
        },
      ],
    }),
    ...agents({ name: "agents-tray-plain-row", doc: "A workflow has no chat of its own, so it can't be opened.", steps: openTray("Agents") }),
  },
  { ...thread({ steps: STEPS, children: KIDS.slice(2, 3) }), ...agents({ name: "agents-tray-pill-done", doc: "The count alone once every agent is done." }) },
  { ...thread({ steps: STEPS, children: KIDS.slice(2, 4) }), ...agents({ name: "agents-tray-pill-failed" }) },

  // Terminals tray
  {
    ...jobs(),
    ...terminals({
      name: "terminals-tray",
      steps: async (page) => {
        await openTray("Terminals")(page);
        await button(`Open ${DEV}`)(page).hover();
        await settle(page);
      },
      actions: {
        "terminals-tray.toggle": pill("Terminals"),
        "terminals-tray.open": button(`Open ${DEV}`),
        "terminals-tray.stop": button(`Stop ${DEV}`),
        "terminals-tray.stop-all": (page) => page.getByRole("button", { name: "Stop All" }),
        "terminals-tray.clear-all": (page) => page.getByRole("button", { name: "Clear All" }),
        "terminals-tray.close": null,
      },
    }),
  },
  {
    ...jobs(),
    ...terminals({
      name: "terminals-tray-finished",
      steps: async (page) => {
        await openTray("Terminals")(page);
        await button("Open pnpm check")(page).hover();
        await settle(page);
      },
      actions: { "terminals-tray.clear": button("Clear pnpm check") },
    }),
  },
  {
    ...jobs(),
    ...terminals({
      name: "terminals-tray-armed",
      steps: async (page) => {
        await openTray("Terminals")(page);
        await page.getByRole("button", { name: "Stop All" }).click();
        await settle(page, 600);
      },
    }),
  },
  {
    ...jobs(),
    ...terminals({
      name: "terminals-tray-job-missing",
      steps: async (page) => {
        await deny("activity.act", "not_found", "No such job.")(page);
        await openTray("Terminals")(page);
        await button(`Open ${DEV}`)(page).hover();
        await button(`Stop ${DEV}`)(page).click();
        await settle(page);
      },
    }),
  },
  {
    ...jobs({ call: { "activity.act": { error: "The server stopped answering." } } }),
    ...terminals({
      name: "terminals-tray-stop-failed",
      steps: async (page) => {
        await openTray("Terminals")(page);
        await button(`Open ${DEV}`)(page).hover();
        await button(`Stop ${DEV}`)(page).click();
        await settle(page);
      },
    }),
  },

  // Job output
  {
    ...homeless(),
    ...output({
      name: "job-output",
      doc: "Stays at the end while output arrives.",
      steps: async (page) => {
        await prints(page, LOG);
        await openJob(DEV)(page);
      },
      actions: { "job-output.back": button("Back to terminals"), "job-output.stop": button(`Stop ${DEV}`), "job-output.close": button("Close terminals") },
    }),
  },
  {
    ...homeless(),
    ...output({
      name: "job-output-scrolled-up",
      steps: async (page) => {
        await prints(page, LOG);
        await openJob(DEV)(page);
        await page.getByLabel("Output", { exact: true }).evaluate((element) => (element.scrollTop = 120));
        await settle(page);
      },
    }),
  },
  {
    ...homeless(),
    ...output({
      name: "job-output-cut",
      steps: async (page) => {
        await prints(page, LOG, { before: 90_000 });
        await openJob(DEV)(page);
        await page.getByLabel("Output", { exact: true }).evaluate((element) => (element.scrollTop = 0));
        await settle(page);
      },
    }),
  },
  {
    ...homeless(),
    ...output({
      name: "job-output-empty",
      steps: async (page) => {
        await prints(page, "");
        await openJob(DEV)(page);
      },
    }),
  },
  {
    ...homeless(),
    ...output({
      name: "job-output-ended",
      doc: "A finished job that printed nothing says how it ended. There is no Stop.",
      steps: async (page) => {
        await prints(page, "");
        await openJob("pnpm check")(page);
      },
    }),
  },
  {
    ...homeless(),
    ...output({
      name: "job-output-error",
      steps: async (page) => {
        await prints(page, "", { refused: true });
        await openJob(DEV)(page);
      },
    }),
  },
];
