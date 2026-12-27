import { ago, chat, chatPane, CHATS, NYTE, RETRY, transcript, turn } from "../sample.mjs";
import { AGENTS, ASK, goAway, grid, homeChat, hosted, LAYOUT, newChat, shellWith, showing, TALKS, win } from "../samples/shell.mjs";

const on = (surface) => (name, rest) => ({ ...win, name, surface: `desktop-shell/${surface}`, ...rest });
const header = on("Chat pane header");
const menu = on("Chat pane menu");
const layout = on("Chat pane layout");
const ghost = on("Chat drag ghost");
const fresh = on("New chat screen");
const screen = on("Chat screen");
const side = on("Side Chat panel");
const sides = on("Side Chats menu");

const item = (name) => (page) => page.getByRole("menuitem", { name, exact: true });
const button = (name) => (page) => page.locator("main").getByRole("button", { name, exact: true });
const at = (index) => (page) => page.locator("[data-nyte-pane]").nth(index);
const inPane = (index, name) => (page) => at(index)(page).getByRole("button", { name, exact: true });
const title = (text) => (page) => page.locator("main [data-nyte-pane]").getByText(text, { exact: true }).first();
const menuOf = (text) => (page) => title(text)(page).click({ button: "right" });
const chats = (list, rest = {}) => ({ "chats.watch": { chats: list, pinned: [], more: false, ...rest } });
const HERE = { "nyte:composer:folder:v1": NYTE };

const CHILD = chat("paths", "Read the retry paths", 12, { parent: "chat_retry" });
const TWO = shellWith({ watch: { "desks.watch": grid([[chatPane("chat_retry")], [chatPane("chat_cold")]]) } });
const separator = (page) => page.getByRole("separator", { name: "Resize chat panes" });
const preview = (page) => page.locator("[data-nyte-drop-preview]");

/** Drags a chat's row over a pane, and keeps hold of it. `x` and `y` are shares of the pane. */
const dragOver = (text, index, x, y) => async (page) => {
  const from = await page.locator("nav").getByText(text, { exact: true }).boundingBox();
  const to = await at(index)(page).boundingBox();
  await page.mouse.move(from.x + 20, from.y + 8);
  await page.mouse.down();
  await page.mouse.move(from.x + 60, from.y + 20, { steps: 3 });
  await page.mouse.move(to.x + to.width * x, to.y + to.height * y, { steps: 6 });
};

const write = async (page, text) => {
  await page.locator('main [contenteditable="true"]').first().click();
  await page.keyboard.type(text);
};
const send = (page) => page.keyboard.press("Enter");
const start = (rest = {}) => shellWith({ ...rest, watch: { "desks.watch": grid([[newChat()]]), "models.watch": AGENTS, ...rest.watch } });
const PICTURE = {
  name: "pane-layout.png",
  mimeType: "image/png",
  buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64"),
};
const attach = (page) => page.locator('main input[type="file"]').first().setInputFiles(PICTURE);

const talk = (value, rest = {}) => shellWith({ ...rest, watch: { "turns.watch": value, ...rest.watch } });
const LONG = transcript(
  CHATS[1],
  [
    "Reconnects hammer the server after sleep. Add backoff.",
    "Does it reset when the Mac wakes?",
    "What happens with no network at all?",
    "Log each wait so I can see it.",
  ].map((text, index) =>
    turn(
      `long_${String(index)}`,
      60 - index * 12,
      text,
      "The socket waits 250 ms, then doubles up to 30 s, with jitter.\n\n- `connect/backoff.ts` holds the timing.\n- Waking the machine resets it, and so does a network change.\n- A refused connection stops the loop, because trying again can't help.\n\nTwo tests cover the reset. The first holds the clock still and counts the dials. The second wakes the machine halfway through a wait.",
    ),
  ),
);
const queued = (id, text, delivery = "queue") => ({ id: `entry_${id}`, delivery, text });
const RUNNING = {
  ...LAYOUT,
  live: { run: "run_layout", items: [{ id: "live_1", kind: "text", text: "Both edges now share one resize handle. Next is the drag preview" }] },
};
const asking = (record) => talk(TALKS, { watch: { "desks.watch": showing("chat_release"), "activity.watch": { records: [{ ...ASK, ...record }] } } });
const APPROVAL = {
  kind: "permission",
  title: "Run this command?",
  msg: "gh release create v0.4.4 --notes-file CHANGELOG.md",
  actions: [
    { id: "allow", label: "Allow Once" },
    { id: "deny", label: "Deny" },
  ],
};
const QUESTION = {
  kind: "question",
  title: "Channel",
  questions: [
    {
      header: "Channel",
      question: "Which channel should 0.4.4 go to?",
      options: [
        { label: "Stable", description: "Everyone gets it today." },
        { label: "Canary", description: "Only canary builds get it." },
      ],
    },
  ],
};
const SECRET = {
  kind: "secret",
  title: "GitHub token",
  msg: "Used to upload the release files.",
  url: "https://github.com/settings/tokens",
  actions: [{ id: "decline", label: "Decline" }],
};
const TRAY = [queued("q1", "Then run the layout tests."), queued("q2", "Update the board in design/ too.")];

const aside = (id, text, rest = {}) => chat(id, text, 6, { parent: "chat_retry", side: true, ...rest });
const ASIDES = [aside("side_1", "What is jitter for?"), aside("side_2", "Does iOS use the same timing?")];
const asides = (list, talks = [], rest = {}) =>
  shellWith({
    ...rest,
    watch: {
      "turns.watch": [
        ...talks,
        ...list.map((one) => ({
          when: { chat: one.id },
          value: transcript(one, [turn(one.id, 7, one.title, "Yes. The iOS bridge imports `backoff.ts`, so a change there reaches the phone too.")]),
        })),
        ...TALKS,
      ],
      ...rest.watch,
    },
    call: {
      "chats.list": [
        { when: { side: true }, value: { chats: list } },
        { when: {}, value: { chats: [] } },
      ],
      ...rest.call,
    },
  });
const aloud = async (page) => {
  await page.keyboard.press("Meta+j");
  await panel(page).waitFor();
  await page.waitForTimeout(400);
};
const panel = (page) => page.locator("[data-side-chat]");
const inSide = (name) => (page) => panel(page).getByRole("button", { name, exact: true });
const askAside = async (page) => {
  await aloud(page);
  await panel(page).locator('[contenteditable="true"]').click();
  await page.keyboard.type("Does iOS use the same timing?");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(300);
};
const host = (page) => page.locator("main").getByRole("button", { name: /^Host: /u });

export default [
  header("pane-header", {
    actions: {
      "pane-header.menu": title("Fix reconnect backoff"),
      "pane-header.split-right": button("Split Right"),
      "pane-header.split-down": button("Split Down"),
      "pane-header.new-window": button("Open in New Window"),
      "pane-header.workbench": button("Open workbench panel"),
    },
  }),
  header("pane-header-several", {
    doc: "The pane without focus is dimmed.",
    server: TWO,
    actions: {
      "pane-header.zoom": inPane(0, "Maximize Pane"),
      "pane-header.close": inPane(0, "Close Pane"),
      "pane-header.workbench": inPane(0, "Open workbench panel"),
    },
  }),
  header("pane-header-zoomed", {
    server: shellWith({ watch: { "desks.watch": grid([[chatPane("chat_retry")], [chatPane("chat_cold")]], "pane_1") } }),
    actions: { "pane-header.zoom": button("Restore Pane") },
  }),
  header("pane-header-draft", { storage: HERE, server: start(), actions: { "pane-header.split-right": button("Split Right") } }),
  header("pane-header-unknown", {
    doc: "The window has no row for this chat, so its title has no menu.",
    server: shellWith({ watch: { "desks.watch": showing("chat_gone") } }),
    actions: {},
  }),
  header("pane-header-child", {
    server: talk(
      transcript(CHILD, [
        turn("paths", 13, "Read every place that dials the server.", "Three places dial it: `open.ts`, `relay.ts` and the iOS bridge. Only `open.ts` retries."),
      ]),
      { watch: { ...chats([...CHATS, CHILD]), "desks.watch": showing("chat_paths") } },
    ),
    actions: { "pane-header.back": button("Back to parent chat") },
  }),
  header("pane-header-renaming", {
    steps: async (page) => {
      await menuOf("Fix reconnect backoff")(page);
      await item("Rename Chat…")(page).click();
    },
    actions: { "pane-header.rename-field": (page) => page.locator("main").getByRole("textbox", { name: "Rename Fix reconnect backoff" }) },
  }),
  header("pane-header-limit", {
    doc: "At six panes, both splits are disabled.",
    width: 1440,
    height: 900,
    storage: HERE,
    server: start({
      watch: {
        "desks.watch": grid([
          [chatPane("chat_retry"), chatPane("chat_cold")],
          [chatPane("chat_layout"), chatPane("chat_order")],
          [chatPane("chat_release"), newChat()],
        ]),
      },
    }),
    actions: { "pane-header.split-right": inPane(0, "Split Right"), "pane-header.split-down": inPane(0, "Split Down") },
  }),
  header("pane-header-no-folder", {
    doc: "A chat outside every folder has no workbench.",
    server: talk(
      transcript(homeChat("trip", "Plan the Lisbon trip", 90), [
        turn("trip", 92, "Three days in Lisbon in May. What should I book first?", "Book the train to Sintra and the Gulbenkian. Both sell out in May."),
      ]),
      { watch: { ...chats([...CHATS, homeChat("trip", "Plan the Lisbon trip", 90)]), "desks.watch": showing("chat_trip") } },
    ),
    actions: { "pane-header.menu": title("Plan the Lisbon trip") },
  }),

  menu("pane-menu", {
    steps: menuOf("Fix reconnect backoff"),
    actions: {
      "pane-menu.pin": item("Pin Chat"),
      "pane-menu.rename": item("Rename Chat…"),
      "pane-menu.fork": item("Fork Chat"),
      "pane-menu.copy": item("Copy"),
    },
  }),
  menu("pane-menu-copy", {
    steps: async (page) => {
      await menuOf("Fix reconnect backoff")(page);
      await item("Copy")(page).click();
      await item("Chat ID")(page).waitFor();
    },
    actions: { "pane-menu.copy-title": item("Title"), "pane-menu.copy-folder": item("Folder Path"), "pane-menu.copy-id": item("Chat ID") },
  }),
  menu("pane-menu-pinned", {
    server: shellWith({
      watch: chats(
        CHATS.filter(({ id }) => id !== "chat_retry"),
        { pinned: [{ ...CHATS[1], pinned: true }] },
      ),
    }),
    steps: menuOf("Fix reconnect backoff"),
    actions: { "pane-menu.pin": item("Unpin Chat") },
  }),
  menu("pane-menu-subagent", {
    doc: "Subagent chats can't be pinned.",
    server: talk(transcript(CHILD, [turn("paths", 13, "Read every place that dials the server.", "Three places dial it. Only `open.ts` retries.")]), {
      watch: { ...chats([...CHATS, CHILD]), "desks.watch": showing("chat_paths") },
    }),
    steps: menuOf("Read the retry paths"),
    actions: { "pane-menu.pin": item("Pin Chat") },
  }),
  menu("pane-menu-running", {
    doc: "A working chat can't be forked here.",
    server: shellWith({ watch: { "desks.watch": showing("chat_layout") } }),
    steps: menuOf("Move the sidebar to any edge"),
    actions: { "pane-menu.rename": item("Rename Chat…") },
  }),
  menu("pane-menu-no-folder", {
    server: talk(
      transcript(homeChat("trip", "Plan the Lisbon trip", 90), [
        turn("trip", 92, "Three days in Lisbon in May. What should I book first?", "Book the train to Sintra and the Gulbenkian. Both sell out in May."),
      ]),
      { watch: { ...chats([...CHATS, homeChat("trip", "Plan the Lisbon trip", 90)]), "desks.watch": showing("chat_trip") } },
    ),
    steps: async (page) => {
      await menuOf("Plan the Lisbon trip")(page);
      await item("Copy")(page).click();
      await item("Chat ID")(page).waitFor();
    },
    actions: { "pane-menu.copy-title": item("Title"), "pane-menu.copy-id": item("Chat ID") },
  }),

  layout("pane-layout", {
    server: TWO,
    actions: {
      "pane-layout.focus": at(1),
      "pane-layout.resize": separator,
      "pane-layout.resize-step": separator,
      "pane-layout.resize-reset": separator,
      "pane-layout.next": null,
      "pane-layout.previous": null,
    },
  }),
  layout("pane-layout-loading", {
    doc: "The saved layout hasn't arrived. The launch splash covers this for up to 3 s.",
    server: { ...shellWith({}), watch: { ...shellWith({}).watch, "desks.watch": undefined } },
    actions: {},
  }),
  layout("pane-layout-resizing", {
    server: TWO,
    steps: async (page) => {
      const box = await separator(page).boundingBox();
      await page.mouse.move(box.x + box.width / 2, 400);
      await page.mouse.down();
      await page.mouse.move(box.x + 120, 400, { steps: 5 });
    },
    actions: { "pane-layout.resize": separator },
  }),
  layout("pane-layout-zoomed", {
    doc: "The other pane is hidden until this one is restored.",
    server: shellWith({ watch: { "desks.watch": grid([[chatPane("chat_retry")], [chatPane("chat_cold")]], "pane_1") } }),
    actions: { "pane-layout.restore": null },
  }),
  layout("pane-layout-drop-edge", {
    server: TWO,
    steps: dragOver("Order form validation", 1, 0.5, 0.9),
    actions: { "pane-layout.drop-edge": preview, "pane-layout.drop-cancel": null },
  }),
  layout("pane-layout-drop-center", { server: TWO, steps: dragOver("Order form validation", 1, 0.5, 0.5), actions: { "pane-layout.drop-center": preview } }),
  layout("pane-layout-drop-refused", {
    doc: "Nothing shows over the pane that already has the chat.",
    server: TWO,
    steps: dragOver("Benchmark cold start", 1, 0.5, 0.5),
    actions: {},
  }),
  layout("pane-layout-refused", {
    server: shellWith({ call: { "desks.change": { error: "conflict" } } }),
    steps: async (page) => {
      await button("Split Right")(page).click();
      await page.getByText("Couldn't change the layout.").waitFor();
    },
    actions: {},
  }),

  ghost("drag-ghost", {
    steps: dragOver("Order form validation", 0, 0.8, 0.5),
    actions: { "drag-ghost.follow": (page) => page.locator('div[aria-hidden="true"]', { hasText: /^Order form validation$/u }).last() },
  }),

  fresh("new-chat-screen", {
    storage: HERE,
    server: start(),
    actions: {
      "new-chat.answer-chat": (page) => page.getByRole("group", { name: "Answered By" }).getByRole("button", { name: "Chat", exact: true }),
      "new-chat.answer-host": (page) => page.getByRole("group", { name: "Answered By" }).getByRole("button", { name: "Studio", exact: true }),
      "new-chat.answer-agent": button("Claude Code"),
      "new-chat.agents-menu": button("Harnesses and Agents"),
      "new-chat.compose": (page) => page.locator('main [contenteditable="true"]'),
      "new-chat.workspace": button("Workspace: nyte"),
      "new-chat.branch": button("Branch: main"),
    },
  }),
  fresh("new-chat-screen-typed", {
    storage: HERE,
    server: start(),
    steps: (page) => write(page, "Draft a changelog for 0.4.4"),
    actions: { "new-chat.send": (page) => page.locator("main form").getByRole("button", { name: /^Send/u }) },
  }),
  fresh("new-chat-screen-many-agents", {
    doc: "The strip of agents scrolls sideways, with faded edges.",
    width: 900,
    storage: HERE,
    server: start({
      watch: {
        "models.watch": {
          ...AGENTS,
          providers: [
            ...AGENTS.providers,
            ...["Amp", "Devin", "Droid", "Grok", "Mistral Vibe"].map((name) => ({
              ...AGENTS.providers.at(-1),
              id: name.toLowerCase().replaceAll(" ", "-"),
              name,
            })),
          ],
        },
      },
    }),
    actions: { "new-chat.agent-strip": (page) => page.getByRole("group", { name: "Agents", exact: true }).locator("..") },
  }),
  fresh("new-chat-screen-no-provider", {
    doc: "Sending waits: Add a model provider first.",
    storage: HERE,
    server: start({ watch: { "models.watch": { connected: true, disabled: [], default: {}, listings: [], providers: [] } } }),
    steps: (page) => write(page, "Draft a changelog for 0.4.4"),
    actions: { "new-chat.answer-chat": (page) => page.getByRole("group", { name: "Answered By" }).getByRole("button", { name: "Chat", exact: true }) },
  }),
  fresh("new-chat-screen-offline", { storage: HERE, server: start({ state: hosted() }), steps: goAway, actions: {} }),
  fresh("new-chat-screen-attaching", {
    storage: HERE,
    server: start(),
    serve: (request) => (request.method() === "POST" || request.method() === "PUT" ? null : undefined),
    steps: attach,
    actions: {},
  }),
  fresh("new-chat-screen-attachment-error", {
    storage: HERE,
    server: start(),
    serve: (request) => (request.method() === "POST" || request.method() === "PUT" ? { status: 500, body: "The disk is full." } : undefined),
    steps: attach,
    actions: {},
  }),
  fresh("new-chat-screen-sending", {
    storage: HERE,
    server: start(),
    steps: async (page) => {
      await write(page, "Draft a changelog for 0.4.4");
      await send(page);
    },
    actions: {},
  }),
  fresh("new-chat-screen-failed", {
    storage: HERE,
    server: start({ call: { "chats.create": { error: "The folder /Users/sam/Developer/nyte can't be read." } } }),
    steps: async (page) => {
      await write(page, "Draft a changelog for 0.4.4");
      await send(page);
      await page.getByText("Couldn’t start the chat.").waitFor();
    },
    actions: { "new-chat.retry": button("Try Again") },
  }),
  fresh("new-chat-screen-retrying", {
    doc: "Sending waits: Wait for the chat to start.",
    storage: HERE,
    server: start({ call: { "chats.create": { error: "The folder /Users/sam/Developer/nyte can't be read." } } }),
    steps: async (page) => {
      await write(page, "Draft a changelog for 0.4.4");
      await send(page);
      await page.getByText("Couldn’t start the chat.").waitFor();
      await page.evaluate(() => delete window.nyteScene.call["chats.create"]);
      await button("Try Again")(page).click();
    },
    actions: {},
  }),
  fresh("new-chat-screen-home", {
    doc: "No folder is chosen, so there is no branch.",
    server: start(),
    actions: { "new-chat.workspace": button("Workspace: Home") },
  }),
  fresh("new-chat-screen-worktree", {
    storage: HERE,
    server: start({
      call: {
        "git.refs": {
          branches: [
            { name: "main", commit: "28a7e503" },
            { name: "sidebar-edges", commit: "20fd7a77" },
          ],
        },
      },
    }),
    steps: async (page) => {
      await button("Branch: main")(page).click();
      await page.getByText("New Worktree").click();
      await page.keyboard.press("Escape");
    },
    actions: { "new-chat.branch": button("New worktree: Worktree from main") },
  }),

  screen("chat-screen", {
    server: talk(
      transcript(
        CHATS[1],
        [
          turn(
            "cited",
            16,
            "Reconnects hammer the server after sleep. Add backoff.",
            "The socket now waits 250 ms, then doubles up to 30 s, with jitter. The numbers follow [the AWS note on jitter](https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/).\n\n- `packages/sdk/src/connect/backoff.ts` holds the timing.\n- Two tests cover the reset.",
          ),
        ],
        {
          runs: [
            {
              id: "run_cited",
              status: "completed",
              created_at: ago(16),
              ended_at: ago(14),
              changes: {
                files: [
                  { path: "packages/sdk/src/connect/backoff.ts", status: "added", added: 48, removed: 0 },
                  { path: "packages/sdk/src/connect/open.ts", status: "modified", added: 12, removed: 31 },
                ],
                added: 60,
                removed: 31,
              },
            },
          ],
        },
      ),
    ),
    actions: {
      "chat-screen.fork-entry": (page) => page.locator("main").getByRole("button", { name: /fork/iu }),
      "chat-screen.open-link": (page) => page.locator("main").getByRole("link", { name: "the AWS note on jitter" }),
      "chat-screen.open-file": (page) => page.locator("main").getByText("backoff.ts").first(),
      "chat-screen.open-changes": (page) => page.locator("main").getByText("open.ts").last(),
      "chat-screen.host": host,
      "chat-screen.drop-files": null,
      "chat-screen.toggle-side-chat": null,
    },
  }),
  screen("chat-screen-sidechat-command", {
    steps: async (page) => {
      await write(page, "/side");
      await page.waitForTimeout(200);
    },
    actions: { "chat-screen.sidechat-command": (page) => page.getByRole("option", { name: /sidechat/u }) },
  }),
  screen("chat-screen-host-menu", { steps: (page) => host(page).click(), actions: { "chat-screen.host": host } }),
  screen("chat-screen-loading", {
    server: { ...shellWith({}), watch: { ...shellWith({}).watch, "turns.watch": undefined } },
    steps: (page) => page.waitForTimeout(600),
    actions: {},
  }),
  screen("chat-screen-empty", { server: talk(transcript(CHATS[1], [])), actions: {} }),
  screen("chat-screen-load-error", {
    server: talk({ $fails: "The chat's history can't be read." }, { call: { "chats.read": { error: "The chat's history can't be read." } } }),
    actions: { "chat-screen.retry": button("Try Again") },
  }),
  screen("chat-screen-running", { server: talk(RUNNING, { watch: { "desks.watch": showing("chat_layout") } }), actions: {} }),
  screen("chat-screen-stopping", {
    server: talk(
      { ...RUNNING, runs: [{ ...RUNNING.runs[0], status: "stopping" }] },
      { watch: { ...chats([{ ...CHATS[0], status: "stopping" }, ...CHATS.slice(1)]), "desks.watch": showing("chat_layout") } },
    ),
    actions: {},
  }),
  screen("chat-screen-offline", { server: shellWith({ state: hosted() }), steps: goAway, actions: {} }),
  screen("chat-screen-approval", { server: asking(APPROVAL), actions: {} }),
  screen("chat-screen-secret", { server: asking(SECRET), actions: {} }),
  screen("chat-screen-question", { server: asking(QUESTION), actions: {} }),
  screen("chat-screen-own-words", {
    doc: "The composer answers the question.",
    server: asking(QUESTION),
    steps: (page) => write(page, "Canary first, then stable on Monday"),
    actions: {},
  }),
  screen("chat-screen-queued", { server: talk({ ...RUNNING, inbox: TRAY }, { watch: { "desks.watch": showing("chat_layout") } }), actions: {} }),
  screen("chat-screen-held", {
    doc: "The chat stopped with messages waiting. They stay here until you send them.",
    server: talk({
      ...transcript(CHATS[1], RETRY.turns, { inbox: [queued("s1", "Skip the jitter on the first try.", "steer"), ...TRAY] }),
      chat: { ...RETRY.chat, held: true },
      runs: [{ ...RETRY.runs[0], status: "stopped" }],
    }),
    actions: {},
  }),
  screen("chat-screen-editing-queued", {
    server: talk({ ...RUNNING, inbox: TRAY }, { watch: { "desks.watch": showing("chat_layout") } }),
    steps: async (page) => {
      await page.getByText(TRAY[0].text).hover();
      await page.locator("main").getByRole("button", { name: "Edit Queued Message" }).first().click();
    },
    actions: {},
  }),
  screen("chat-screen-background", {
    doc: "One subagent and one terminal still work after the reply.",
    server: shellWith({
      watch: {
        ...chats([...CHATS, { ...CHILD, status: "running", started_at: ago(3) }]),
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
          { when: {}, value: { chats: [{ ...CHILD, status: "running", started_at: ago(3) }] } },
        ],
      },
    }),
    actions: {},
  }),
  screen("chat-screen-scrolled-up", {
    server: talk(LONG),
    steps: async (page) => {
      await page.mouse.move(650, 400);
      await page.mouse.wheel(0, -500);
      await page.waitForTimeout(400);
    },
    actions: { "chat-screen.scroll-bottom": button("Scroll to bottom") },
  }),

  side("side-chat", {
    doc: "Only \u2318J and /sidechat open it.",
    server: asides(ASIDES),
    steps: aloud,
    actions: {
      "side-chat.switch": inSide("Side Chats"),
      "side-chat.add-to-chat": inSide("Add to Chat"),
      "side-chat.archive": inSide("Archive Side Chat"),
      "side-chat.ask": (page) => panel(page).locator('[contenteditable="true"]'),
    },
  }),
  side("side-chat-new", {
    server: asides([]),
    steps: aloud,
    actions: { "side-chat.ask": (page) => panel(page).locator('[contenteditable="true"]'), "side-chat.switch": inSide("Side Chats") },
  }),
  side("side-chat-starting", { server: asides([]), steps: askAside, actions: {} }),
  side("side-chat-failed", {
    doc: "The question is kept.",
    server: asides([], [], { call: { "chats.create": { error: "The host is out of disk space." } } }),
    steps: askAside,
    actions: { "side-chat.ask": (page) => panel(page).locator('[contenteditable="true"]') },
  }),
  side("side-chat-no-reply", {
    doc: "Add to Chat waits: Available after a reply.",
    server: asides(
      [{ ...ASIDES[1], status: "running", started_at: ago(1) }],
      [
        {
          when: { chat: "chat_side_2" },
          value: transcript(ASIDES[1], [turn("side_2", 1, "Does iOS use the same timing?", "", { answer: undefined, work: {} })], {
            runs: [{ id: "run_side_2", status: "running", created_at: ago(1) }],
          }),
        },
      ],
    ),
    steps: aloud,
    actions: { "side-chat.add-to-chat": inSide("Add to Chat") },
  }),
  side("side-chat-unread", {
    doc: "A reply came while another tab was on show. The tab has a dot.",
    server: asides([ASIDES[0], { ...ASIDES[1], unread: true }], [], {
      watch: {
        "desks.watch": {
          desks: [
            {
              ...showing("chat_retry").desks[0],
              benches: [
                {
                  folder: NYTE,
                  tabs: [
                    { id: "bench_side", kind: "side" },
                    { id: "bench_changes", kind: "changes", state: { scope: { kind: "uncommitted" } } },
                  ],
                  layout: {
                    root: {
                      kind: "stack",
                      id: "bench_stack",
                      active: "bench_2",
                      panes: [
                        { kind: "pane", id: "bench_1", content: "bench_side" },
                        { kind: "pane", id: "bench_2", content: "bench_changes" },
                      ],
                    },
                  },
                },
              ],
            },
          ],
        },
      },
      call: { "git.status": { cursor: "1", repository: { root: NYTE, branch: "main", head: "28a7e50312c4" }, files: [] }, "git.changes": { files: [] } },
    }),
    steps: async (page) => {
      await button("Open workbench panel")(page).click();
      await page.waitForTimeout(500);
    },
    actions: {},
  }),
  side("side-chat-no-chat", {
    storage: HERE,
    server: shellWith({
      watch: {
        "desks.watch": {
          desks: [
            {
              ...grid([[newChat()]]).desks[0],
              benches: [
                { folder: NYTE, tabs: [{ id: "bench_side", kind: "side" }], layout: { root: { kind: "pane", id: "bench_pane", content: "bench_side" } } },
              ],
            },
          ],
        },
      },
    }),
    steps: async (page) => {
      await button("Open workbench panel")(page).click();
      await page.waitForTimeout(400);
    },
    actions: {},
  }),

  sides("side-chats-menu", {
    server: asides(ASIDES),
    steps: async (page) => {
      await aloud(page);
      await inSide("Side Chats")(page).click();
    },
    actions: { "side-chats-menu.show": item("What is jitter for?"), "side-chats-menu.new": item("New Side Chat") },
  }),
  sides("side-chats-menu-none", {
    server: asides([]),
    steps: async (page) => {
      await aloud(page);
      await inSide("Side Chats")(page).click();
    },
    actions: { "side-chats-menu.new": item("New Side Chat") },
  }),
];
