import { ago, chat, CHATS, transcript, turn } from "../sample.mjs";
import { grid, LAYOUT, newChat, say, shellWith, showing, win } from "../samples/shell.mjs";
import { bench, changesTab, repository, withBench } from "../samples/workbench.mjs";

const on = (surface) => (name, rest) => ({ ...win, name, surface: `desktop-shell/${surface}`, ...rest });
const signIn = on("Sign-in panels");
const comment = (name, rest) => ({ ...rest, name, surface: "desktop-shell/Comment box" });
const diff = on("Diff view");
const prose = on("Prose");
const tray = on("Tray");

const button = (name) => (page) => page.getByRole("button", { name, exact: true });
const field = (name) => (page) => page.getByRole("textbox", { name, exact: true });
const main = (page) => page.locator("main");

/** Models settings, with a provider whose sign-in has begun and sent these steps. */
const signing = (name, [first, ...rest], { steps, call = {}, bridge, before, ...more } = {}) =>
  signIn(name, {
    page: "settings.html?page=providers",
    width: 860,
    height: 640,
    server: shellWith({
      watch: {
        "accounts.login": first,
        "models.watch": {
          connected: true,
          disabled: [],
          default: {},
          listings: [],
          providers: [
            {
              id: "antigravity",
              name: "Antigravity",
              kind: "acp",
              configured: false,
              sign_in: [{ method: "oauth", name: "Google account" }],
              accounts: [],
              models: [],
            },
          ],
        },
      },
      call,
    }),
    ...(bridge === undefined ? {} : { bridge }),
    ...(before === undefined ? {} : { before }),
    steps: async (page) => {
      await page.getByRole("button", { name: "Sign In to Antigravity" }).click();
      await page.waitForTimeout(200);
      for (const step of rest) await say(page, "accounts.login", step);
      await page.mouse.move(430, 20);
      await steps?.(page);
      await page.waitForTimeout(200);
    },
    ...more,
  });
const DEVICE = { type: "open", url: "https://github.com/login/device", code: "8F4C-21D9", message: "The code works for 15 minutes." };
const PAGE = { type: "open", url: "https://accounts.google.com/o/oauth2/auth?client_id=sample" };
const CHOICE = {
  type: "choose",
  message: "Which account should Nyte use?",
  options: [
    { id: "personal", label: "Personal" },
    { id: "work", label: "Work" },
  ],
};
const PROMPT = { type: "paste", message: "Name of your Google Cloud project" };
const clipboard = (works) => async (page) => {
  await win.before(page);
  await page.addInitScript((ok) => {
    const answer = () => (ok ? Promise.resolve() : Promise.reject(new Error("Denied")));
    Object.defineProperty(navigator, "clipboard", { value: { writeText: answer, write: answer } });
  }, works);
};

const EDITED = repository(["connect/socket.ts", "docs/reconnect.md"]);
const review = (steps, watch = {}) => withBench({ tabs: [changesTab()], watch: { ...EDITED.watch, ...watch }, call: EDITED.call, steps });
const openBox = (page) => page.getByRole("button", { name: "Comment on connect/socket.ts" }).click();
const typed = async (page) => {
  await openBox(page);
  await field("Comment")(page).fill("Clear the timer in close too.");
};
const line = (page, number) => page.locator(`[data-changes-stack] [data-column-number="${String(number)}"]`).first();
const WITHOUT_CHAT = { desks: [{ ...bench([changesTab()]).desks[0], tabs: grid([[newChat()]]).desks[0].tabs }] };

/** A chat whose last reply is this. */
const reply = (text, rest = {}) =>
  shellWith({
    ...rest,
    watch: { "turns.watch": transcript(CHATS[1], [turn("prose", 16, "Reconnects hammer the server after sleep. Add backoff.", text)]), ...rest.watch },
  });
const CHILD = chat("paths", "Read the retry paths", 12, { parent: "chat_retry" });
const FILE = "packages/sdk/src/connect/backoff.ts";
const CODE =
  "The socket waits, then doubles.\n\n```ts\nconst wait = Math.min(LONGEST, FIRST * 2 ** failures);\nreturn jitter(wait);\n```\n\nThe rest is unchanged.";
const CHART = "```mermaid\nflowchart LR\n  Open --> Lost\n  Lost --> Wait\n  Wait --> Open\n```";

const LISTENERS = Array.from({ length: 70 }, (_, index) => `  ["${["open", "close", "wake", "message", "error"][index % 5]}.${String(index + 1)}", report],`);
const source = (first, last) =>
  ["export const listeners = [", ...LISTENERS.slice(0, 8), first, ...LISTENERS.slice(9, 58), last, ...LISTENERS.slice(59), "];", ""].join("\n");
const EDIT = {
  key: "edit_1",
  entry: "entry_edit_1",
  kind: "tool",
  name: "edit",
  label: "Edit",
  tool: { kind: "edit" },
  input: { path: "packages/sdk/src/connect/listeners.ts" },
  outcome: "ok",
  created_at: ago(15),
  started_at: ago(15),
  ended_at: ago(15),
  edits: [{ path: "packages/sdk/src/connect/listeners.ts", status: "modified", added: 2, removed: 2, old: "blob_old", new: "blob_new" }],
};
const EDITING = shellWith({
  watch: {
    "turns.watch": transcript(CHATS[1], [
      turn("edit", 16, "Send failed dials to the retry queue.", "Failed dials now go to the queue.", { steps: [EDIT], work: { steps: 1, calls: 1 } }),
    ]),
  },
  call: {
    "git.blob": [
      { when: { id: "blob_old" }, value: { blob: { text: source('  ["error.9", report],', '  ["error.59", report],') } } },
      { when: { id: "blob_new" }, value: { blob: { text: source('  ["error.9", retry],', '  ["error.59", retry],') } } },
    ],
  },
});
const openDiff = async (page) => {
  await main(page)
    .getByText(/^Worked for/u)
    .click();
  await page.waitForTimeout(300);
  await main(page).getByText("Edited", { exact: true }).last().click();
  await page.waitForTimeout(1500);
};
const expander = (name) => (page) => main(page).getByRole("button", { name, exact: true });

const queued = (count) =>
  Array.from({ length: count }, (_, index) => ({
    id: `entry_q${String(index)}`,
    delivery: "queue",
    text: [
      "Then run the layout tests.",
      "Update the board in design/ too.",
      "Check the drag preview on a small window.",
      "Say which files changed.",
      "Keep the default width at 250 px.",
    ][index % 5],
  }));
const queue = (count) => shellWith({ watch: { "turns.watch": { ...LAYOUT, inbox: queued(count) }, "desks.watch": showing("chat_layout") } });
const KID = { ...CHILD, status: "running", started_at: ago(3) };
const WORKING = shellWith({
  watch: {
    "chats.watch": { chats: [...CHATS, KID], pinned: [], more: false },
    "activity.watch": {
      records: [
        {
          id: "job_canary",
          app: "job",
          state: "working",
          title: "pnpm canary --watch",
          chat: "chat_retry",
          run: "run_retry",
          actions: [{ id: "stop", label: "Stop" }],
        },
      ],
    },
  },
  call: {
    "chats.list": [
      { when: { side: true }, value: { chats: [] } },
      { when: {}, value: { chats: [KID] } },
    ],
  },
});
const pill = (index) => async (page) => {
  await page.locator('[data-slot="pills"] button').nth(index).click();
  await page.waitForTimeout(300);
};

export default [
  signing("sign-in-device", [DEVICE], {
    doc: "Shown here in Models. MCP servers in Customize use the same panels.",
    actions: {
      "sign-in.device-link": (page) => page.getByRole("link", { name: "github.com/login/device" }),
      "sign-in.device-copy": button("Copy Sign-In Code"),
    },
  }),
  signing("sign-in-device-copied", [DEVICE], {
    before: clipboard(true),
    steps: (page) => button("Copy Sign-In Code")(page).click(),
    actions: { "sign-in.device-copy": button("Copy Sign-In Code") },
  }),
  signing("sign-in-device-copy-failed", [DEVICE], { before: clipboard(false), steps: (page) => button("Copy Sign-In Code")(page).click(), actions: {} }),
  signing("sign-in-browser", [PAGE], { actions: { "sign-in.open-page": (page) => page.getByRole("link", { name: "Open accounts.google.com" }) } }),
  signing("sign-in-browser-code", [PAGE, { type: "paste" }], {
    actions: {
      "sign-in.open-page": (page) => page.getByRole("link", { name: "Open accounts.google.com" }),
      "sign-in.code": field("Code or address"),
      "sign-in.finish": button("Finish Sign-In"),
    },
  }),
  signing("sign-in-sending", [PAGE, { type: "paste" }], {
    steps: async (page) => {
      await field("Code or address")(page).fill("4/0AVG7fiR");
      await button("Finish Sign-In")(page).click();
    },
    actions: {},
  }),
  signing("sign-in-sent", [PAGE, { type: "paste" }], {
    call: { "accounts.answer": {} },
    steps: async (page) => {
      await field("Code or address")(page).fill("4/0AVG7fiR");
      await button("Finish Sign-In")(page).click();
    },
    actions: {},
  }),
  signing("sign-in-send-failed", [PAGE, { type: "paste" }], {
    call: { "accounts.answer": { error: "The host didn't answer." } },
    steps: async (page) => {
      await field("Code or address")(page).fill("4/0AVG7fiR");
      await button("Finish Sign-In")(page).click();
      await page.getByText("Couldn't send that.").waitFor();
    },
    actions: {},
  }),
  signing("sign-in-open-failed", [PAGE], {
    bridge: { ...win.bridge, nyteShell: { ...win.bridge.nyteShell, openExternal: { $fails: "No browser is set." } } },
    doc: "The toast says Open Sign-In Page, but the button names the site.",
    actions: {},
  }),
  signing("sign-in-choice", [CHOICE], { actions: { "sign-in.option": button("Work") } }),
  signing("sign-in-prompt", [PROMPT], { actions: { "sign-in.prompt": field(PROMPT.message), "sign-in.continue": button("Continue") } }),
  signing("sign-in-secret", [{ ...PROMPT, message: "One-time password", secret: true }], {
    steps: (page) => field("One-time password")(page).fill("493027"),
    actions: { "sign-in.show-secret": button("Show secret") },
  }),

  comment("comment-box", {
    ...review(typed),
    doc: "Shown here in Changes. Nyte Code review uses the same box.",
    actions: { "comment.field": field("Comment"), "comment.cancel": button("Cancel"), "comment.send": button("Add to Chat") },
  }),
  comment("comment-box-empty", { ...review(openBox), actions: { "comment.send": button("Add to Chat") } }),
  comment("comment-box-range", {
    ...review(async (page) => {
      await line(page, 14).hover();
      const plus = await page.locator("[data-utility-button]").first().boundingBox();
      await page.mouse.move(plus.x + 8, plus.y + 8);
      await page.mouse.down();
      await page.mouse.move(plus.x + 8, plus.y + 48, { steps: 5 });
      await page.mouse.up();
    }),
    actions: {},
  }),
  comment("comment-box-old-side", {
    ...review(async (page) => {
      await page.locator("[data-changes-stack] [data-column-number][data-line-type*=deletion]").first().hover();
      await page.locator("[data-utility-button]").first().click();
    }),
    actions: {},
  }),
  comment("comment-box-no-chat", {
    ...review(
      async (page) => {
        await typed(page);
        await button("Add to Chat")(page).click();
        await page.getByText("Couldn’t add the comment").waitFor();
      },
      { "desks.watch": WITHOUT_CHAT },
    ),
    storage: { "nyte:composer:folder:v1": "/Users/sam/Developer/nyte" },
    actions: {},
  }),

  diff("diff-view", {
    doc: "Only the edit card uses this view, so the card and raw text styles never show.",
    server: EDITING,
    steps: openDiff,
    actions: {
      "diff.expand-above": expander("Show 20 more lines above"),
      "diff.expand-below": expander("Show 20 more lines below"),
      "diff.expand-all": expander("Expand the entire hidden region"),
    },
  }),
  diff("diff-view-expanded", {
    server: EDITING,
    steps: async (page) => {
      await openDiff(page);
      await expander("Show 20 more lines below")(page).first().click();
      await page.waitForTimeout(500);
    },
    actions: {},
  }),

  prose("prose", {
    server: reply(
      `The numbers follow [the AWS note on jitter](https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/).\n\n- \`${FILE}\` holds the timing.\n- [Read the retry paths](agent:chat_paths) lists every place that dials.\n\n![Waits between dials](https://nyte.example/waits.png)\n\n\`\`\`ts\nconst wait = Math.min(LONGEST, FIRST * 2 ** failures);\n\`\`\``,
      {
        watch: { "chats.watch": { chats: [...CHATS, CHILD], pinned: [], more: false } },
        call: {
          "chats.list": [
            { when: { side: true }, value: { chats: [] } },
            { when: {}, value: { chats: [CHILD] } },
          ],
        },
      },
    ),
    doc: "A picture shows as its words.",
    steps: (page) => main(page).locator("pre").first().hover(),
    actions: {
      "prose.link": (page) => main(page).getByRole("link", { name: "the AWS note on jitter" }),
      "prose.file": (page) => main(page).getByText(FILE),
      "prose.agent": (page) => main(page).getByText("Read the retry paths"),
      "prose.copy-code": (page) => main(page).getByRole("button", { name: /^Copy .*code block$/u }),
    },
  }),
  prose("prose-copied", {
    before: clipboard(true),
    server: reply(CODE),
    steps: async (page) => {
      await main(page).locator("pre").first().hover();
      await main(page)
        .getByRole("button", { name: /^Copy .*code block$/u })
        .click();
      await page.waitForTimeout(300);
    },
    actions: {},
  }),
  prose("prose-tooltip", {
    server: reply(`\`${FILE}\` holds the timing.`),
    steps: async (page) => {
      await main(page).getByText(FILE).hover();
      await page.waitForTimeout(900);
    },
    actions: { "prose.file": (page) => main(page).getByText(FILE).first() },
  }),
  prose("prose-diagram", {
    server: reply(CHART),
    steps: (page) => button("Show Source")(page).waitFor({ timeout: 15_000 }),
    actions: { "prose.mermaid-source": button("Show Source") },
  }),
  prose("prose-diagram-source", {
    server: reply(CHART),
    steps: async (page) => {
      await button("Show Source")(page).click({ timeout: 15_000 });
      await page.waitForTimeout(400);
    },
    actions: { "prose.mermaid-source": button("Show Diagram") },
  }),
  prose("prose-streaming", {
    doc: "Words fade in as they arrive.",
    server: shellWith({
      watch: {
        "desks.watch": showing("chat_layout"),
        "turns.watch": {
          ...LAYOUT,
          live: {
            run: "run_layout",
            items: [{ id: "live_1", kind: "text", text: "Both edges now share one resize handle. Next is the drag preview, which still" }],
          },
        },
      },
    }),
    actions: {},
  }),

  tray("tray-shell", { doc: "Queued messages. Escape inside gives focus back to the composer.", server: queue(2), actions: { "tray-shell.close": null } }),
  tray("tray-shell-scrolls", { doc: "The list scrolls past 260 px.", server: queue(14), actions: {} }),
  tray("tray-shell-agents", { server: WORKING, steps: pill(0), actions: { "tray-shell.close": null } }),
  tray("tray-shell-terminals", { server: WORKING, steps: pill(1), actions: { "tray-shell.close": null } }),
];
