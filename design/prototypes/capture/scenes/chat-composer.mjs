import {
  attachments,
  AWAY,
  BACKOFF,
  base,
  button,
  chatPane,
  composer,
  deny,
  desk,
  fresh,
  field,
  image,
  MANY_MODELS,
  messages,
  MODELS,
  NYTE,
  open,
  PROMPT,
  REPLY,
  RETRY_ROW,
  RUNNING,
  SKILLS,
  STEPS,
  thread,
  turn,
  WINDOW_PNG,
  CHART_PNG,
  WITH_AGENTS,
} from "../samples/chat.mjs";

const inComposer = (name) => (page) => composer(page).getByRole("button", { name, exact: typeof name === "string" });
const settle = (page, ms = 400) => page.waitForTimeout(ms);
const type = (text) => async (page) => {
  await field(page).click();
  await page.keyboard.type(text);
  await settle(page);
};
const going = (rest) => thread({ turns: [open("retry", 1, PROMPT)], steps: STEPS.slice(0, 3), run: RUNNING, ...rest });
const queued = (id, text, rest) => ({ id: `entry_${id}`, delivery: "queue", text, ...rest });

const main = (scene) => ({ surface: "desktop-chat/Composer", ...scene });
const QUESTION = {
  id: "ask_1",
  app: "claude",
  state: "blocked",
  kind: "question",
  chat: RETRY_ROW.id,
  title: "Longest wait",
  questions: [
    {
      header: "Longest wait",
      question: "How long may the longest wait be?",
      options: [
        { label: "30 s", description: "Quiet on a sleeping server" },
        { label: "10 s", description: "Back sooner" },
      ],
    },
  ],
};

/** Drops, pastes and picks need files the page made itself. */
const withFiles = (type, names) => async (page) => {
  await composer(page).evaluate(
    (form, [event, list]) => {
      const transfer = new DataTransfer();
      for (const name of list) transfer.items.add(new File(["x"], name, { type: "image/png" }));
      form.dispatchEvent(new DragEvent(event, { bubbles: true, cancelable: true, dataTransfer: transfer }));
    },
    [type, names],
  );
  await settle(page);
};
const PNGS = { "reconnects.png": CHART_PNG, "sidebar-right.png": WINDOW_PNG };
const pick =
  (...names) =>
  async (page) => {
    await page
      .locator('input[type="file"]')
      .last()
      .setInputFiles(
        names.map((name) => ({ name, mimeType: name.endsWith(".png") ? "image/png" : "application/octet-stream", buffer: PNGS[name] ?? Buffer.from("x") })),
      );
    await settle(page, 700);
  };
const uploads = (answer) => (request) => (request.method() === "PUT" && request.url().includes("/api/attachments") ? answer : attachments(request));

const add = (scene) => ({ surface: "desktop-chat/Add to Message menu", ...scene });
const item = (name) => (page) => page.getByRole("menuitem", { name });

const suggest = (scene) => ({ surface: "desktop-chat/Suggestion menu", ...scene });
const option = (name) => (page) => page.getByRole("option", { name }).first();

const preview = (scene) => ({ surface: "desktop-chat/Suggestion preview", ...scene });

const chips = (scene) => ({ surface: "desktop-chat/Reference chip", ...scene });
const token = (kind, payload) => {
  const json = JSON.stringify(payload);
  return `@${kind}/${String(json.length)}:${json}`;
};
const LOG = Array.from({ length: 12 }, (_, line) => `12:00:${String(line).padStart(2, "0")} handshake refused, retrying at once`).join("\n");
const FILE = `@file://${BACKOFF}#L12-20`;
const SKILL = `[$canvas](${SKILLS[0].path})`;
const DIFF = token("excerpt", {
  source: { kind: "diff", path: BACKOFF, side: "new", start: 4, end: 6, comment: "Name the numbers" },
  text: "+  tries += 1;\n+  timer = setTimeout(reconnect, wait(tries));",
});
const PAGE = token("excerpt", {
  source: { kind: "browser", url: "http://localhost:5173/chat", selector: "main > button.send" },
  text: '<button class="send">Send</button>',
});
const PASTE = token("clipboard", LOG);
const paste = (text) => async (page) => {
  await field(page).click();
  await page.evaluate((words) => {
    const data = new DataTransfer();
    data.setData("text/plain", words);
    document.activeElement.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data }));
  }, text);
  await settle(page);
};
/** A draft kept from before, so its chips come from where a user would have added them. */
const drafted = (text) => ({ turns: [turn("retry", 16, text, REPLY)] });
/** Opens the sent message in its editor, which holds the same chips with a way to remove them. */
const chipOf = (label) => (page) => messages(page).locator("[data-composer-chip]", { hasText: label }).first();

const files = (scene) => ({ surface: "desktop-chat/Attachments", ...scene });

const picker = (scene) => ({ surface: "desktop-chat/Model picker", ...scene });
const OPUS = { header: { model: { provider: "anthropic", id: "claude-opus-5-6" }, thinking: "high" }, watch: { "models.watch": MANY_MODELS } };
const openPicker = async (page) => {
  await composer(page)
    .getByRole("button", { name: /Opus|Choose a model|GPT|Haiku/ })
    .click();
  await settle(page);
};
const model = (name) => (page) => page.getByRole("menuitem", { name });
const settings = (scene) => ({ surface: "desktop-chat/Model settings", ...scene });
const editModel = (name) => async (page) => {
  await openPicker(page);
  await model(name)(page).hover();
  await model(name)(page).locator("[data-row-edit]").click();
  await settle(page, 600);
};
const card = (scene) => ({ surface: "desktop-chat/Model card", ...scene });

const footer = (scene) => ({ surface: "desktop-chat/Composer footer bar", ...scene });
const branchMenu = (scene) => ({ surface: "desktop-chat/Branch menu", ...scene });
const openBranches = async (page) => {
  await page.getByRole("button", { name: /^Branch: / }).click();
  await settle(page);
};
const branchItem = (name) => (page) => page.getByRole("menuitemradio", { name });
const newBranch = (scene) => ({ surface: "desktop-chat/New Branch dialog", ...scene });
const openNewBranch = async (page) => {
  await openBranches(page);
  await item("New Branch…")(page).click();
  await settle(page);
};
const host = (scene) => ({ surface: "desktop-chat/Host menu", ...scene });

export default [
  // Composer
  {
    ...thread({ steps: STEPS }),
    ...main({
      name: "composer",
      doc: "Send is off until there is something to send. Any printable key pressed elsewhere in the chat lands here.",
      actions: {
        "composer.field": field,
        "composer.send": inComposer("Send Message"),
        "composer.add": inComposer("Add to Message"),
        "composer.model": inComposer(/Opus/),
        "composer.enter": null,
        "composer.newline": null,
        "composer.recall-older": null,
        "composer.recall-newer": null,
        "composer.undo": null,
        "composer.redo": null,
        "composer.type-anywhere": null,
        "composer.paste-files": null,
        "composer.paste-long-text": null,
        "composer.drop-files": null,
        "composer.drop-workbench-file": null,
      },
    }),
  },
  {
    ...thread({ steps: STEPS }),
    ...main({
      name: "composer-draft",
      doc: "Past one and a half lines the controls move below the text.",
      steps: type(
        "Cap the wait at 10 s while a window is in front, and read https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/ first. Keep 30 s for the rest.",
      ),
      actions: { "composer.open-url": (page) => composer(page).getByRole("link").or(field(page).locator("a")) },
    }),
  },
  {
    ...thread({ steps: STEPS, watch: { "desks.watch": desk(chatPane(RETRY_ROW.id), chatPane("chat_cold"), chatPane("chat_tokens")) } }),
    ...main({ name: "composer-collapsed", width: 1060, doc: "A frame under 320 px wide is one line until it has the focus." }),
  },
  {
    ...going(),
    ...main({
      name: "composer-running",
      doc: "Enter steers the run, and Command and Enter queues for the next turn.",
      actions: { "composer.stop": inComposer("Stop Response"), "composer.stop-key": null },
    }),
  },
  { ...going(), ...main({ name: "composer-running-draft", steps: type("Cap it at 10 s."), actions: { "composer.enter-alternate": null } }) },
  {
    ...going({
      watch: {
        "models.watch": { ...MODELS, providers: MODELS.providers.map((one) => ({ ...one, models: one.models.map((each) => ({ ...each, steer: false })) })) },
      },
    }),
    ...main({ name: "composer-running-queue", doc: "For a model that can't be steered." }),
  },
  { ...going({ run: { ...RUNNING, status: "stopping" } }), ...main({ name: "composer-stopping" }) },
  {
    ...going({ inbox: [queued("q1", "Then update the server notes.")] }),
    ...main({
      name: "composer-steer-next",
      doc: "Enter with no text steers the next queued message.",
      steps: async (page) => {
        await field(page).click();
        await settle(page);
      },
      actions: { "composer.steer-next": null },
    }),
  },
  {
    ...going({ records: [QUESTION] }),
    ...main({
      name: "composer-answering",
      doc: "Typing here answers the question in the user's own words.",
      steps: type("Ask me again once it runs on battery."),
      actions: { "composer.dismiss-question": null },
    }),
  },
  {
    ...going({ records: [QUESTION] }),
    ...main({
      name: "composer-disabled",
      doc: "Closed while an answer is being sent.",
      steps: async (page) => {
        await type("Ask me again once it runs on battery.")(page);
        await page.keyboard.press("Enter");
        await settle(page);
      },
    }),
  },
  {
    ...going({ inbox: [queued("q1", "Then update the server notes."), queued("q2", "And run the whole suite.")] }),
    ...main({
      name: "composer-editing-queued",
      steps: async (page) => {
        await page.getByRole("list", { name: "Queued messages" }).getByText("Then update the server notes.").hover();
        await button("Edit Queued Message")(page).first().click();
        await page.mouse.move(700, 500);
        await settle(page);
      },
      actions: { "composer.cancel-queued-edit": inComposer("Cancel Editing"), "composer.save-queued-edit": inComposer("Send Message") },
    }),
  },
  {
    ...going({ inbox: [queued("q1", "Then update the server notes."), queued("q2", "And run the whole suite.")] }),
    ...main({
      name: "composer-sending",
      steps: async (page) => {
        await page.getByRole("list", { name: "Queued messages" }).getByText("Then update the server notes.").hover();
        await button("Edit Queued Message")(page).first().click();
        await page.mouse.move(700, 500);
        await settle(page);
        await page.keyboard.type(" Keep it short.");
        await page.keyboard.press("Enter");
        await settle(page);
      },
    }),
  },
  {
    ...thread({ steps: STEPS }),
    ...main({
      name: "composer-attachments-reading",
      serve: uploads(null),
      steps: async (page) => {
        await type("Match this chart.")(page);
        await pick("reconnects.png")(page);
      },
    }),
  },
  {
    ...thread({ steps: STEPS }),
    ...main({
      name: "composer-attachment-error",
      serve: uploads({ status: 507, contentType: "application/json", body: JSON.stringify({ message: "The disk is full." }) }),
      steps: async (page) => {
        await type("Match this chart.")(page);
        await pick("reconnects.png")(page);
      },
    }),
  },
  {
    ...thread({ steps: STEPS, state: AWAY.state }),
    ...main({ name: "composer-offline", doc: "The text can still be edited.", steps: type("Cap it at 10 s.") }),
  },
  { ...thread({ steps: STEPS }), ...main({ name: "composer-dragging-files", steps: withFiles("dragenter", ["reconnects.png"]) }) },

  // Add to Message menu
  {
    ...thread({ steps: STEPS }),
    ...add({
      name: "add-menu",
      steps: (page) => inComposer("Add to Message")(page).click(),
      actions: { "add-menu.commands": item("Commands and Skills"), "add-menu.mention": item("Mention Context"), "add-menu.attach": item("Attach Files…") },
    }),
  },
  {
    ...thread({ steps: STEPS }),
    ...add({
      name: "add-menu-skills",
      serve: attachments,
      doc: "With an attachment, or in an edit, commands are left out.",
      steps: async (page) => {
        await pick("reconnects.png")(page);
        await inComposer("Add to Message")(page).click();
        await settle(page);
      },
    }),
  },

  // Suggestion menu
  {
    ...thread({ steps: STEPS }),
    ...suggest({
      name: "suggestions",
      steps: type("/"),
      actions: {
        "suggestions.pick-command": option(/^compact/),
        "suggestions.pick-skill": option(/^canvas/),
        "suggestions.hover": option(/^goal/),
        "suggestions.next": null,
        "suggestions.previous": null,
        "suggestions.first-last": null,
        "suggestions.page": null,
        "suggestions.accept": null,
        "suggestions.dismiss": null,
      },
    }),
  },
  {
    ...thread({ steps: STEPS }),
    ...suggest({ name: "suggestions-files", steps: type("@back"), actions: { "suggestions.pick-file": option(/^backoff\.ts/) } }),
  },
  {
    ...thread({ steps: STEPS }),
    ...suggest({ name: "suggestions-argument", steps: type("/review "), actions: { "suggestions.pick-argument": option(/^uncommitted/) } }),
  },
  { ...thread({ steps: STEPS, watch: { "catalog.watch": undefined } }), ...suggest({ name: "suggestions-loading", steps: type("/") }) },
  {
    ...thread({ steps: STEPS, call: { "commands.list": { error: "The server stopped answering." } } }),
    ...suggest({ name: "suggestions-error", steps: type("/") }),
  },
  { ...thread({ steps: STEPS, watch: { "files.watch": undefined } }), ...suggest({ name: "suggestions-files-loading", steps: type("@") }) },
  { ...thread({ steps: STEPS }), ...suggest({ name: "suggestions-empty", steps: type("/deploy") }) },
  { ...thread({ steps: STEPS }), ...suggest({ name: "suggestions-files-empty", steps: type("@Dockerfile") }) },

  // Suggestion preview
  {
    ...thread({ steps: STEPS }),
    ...preview({
      name: "suggestion-preview",
      doc: "A file's path as folders. Past four levels the first ones share a line.",
      steps: async (page) => {
        await type("@back")(page);
        await page.keyboard.press("ArrowDown");
        await settle(page, 700);
      },
      actions: { "suggestion-preview.card": (page) => page.getByLabel(/^Details for /) },
    }),
  },
  {
    ...thread({ steps: STEPS }),
    ...preview({
      name: "suggestion-preview-skill",
      doc: "Shown when the row cuts the description off.",
      steps: async (page) => {
        await type("/nyte")(page);
        await page.keyboard.press("ArrowDown");
        await settle(page, 700);
      },
    }),
  },
  {
    ...thread({
      steps: STEPS,
      call: {
        "commands.list": {
          commands: [
            {
              name: "goal",
              description:
                "Keep working until the goal is met, checking it after every turn and asking only when something is in the way or the budget runs out",
              takes_text: true,
              source: "Linear",
            },
          ],
        },
      },
    }),
    ...preview({
      name: "suggestion-preview-command",
      steps: async (page) => {
        await type("/goal")(page);
        await page.keyboard.press("ArrowDown");
        await settle(page, 700);
      },
    }),
  },

  // Reference chip
  {
    ...thread(drafted(`${PROMPT} Start from ${FILE} with ${SKILL}. ${DIFF} and ${PAGE} show it, and ${PASTE} has the log.`)),
    bridge: { ...base.bridge, nyteBrowser: {} },
    ...chips({
      name: "chip",
      doc: "In a sent message. Pasted text has nothing to open.",
      actions: {
        "chip.open-file": (page) => chipOf("backoff.ts:12-20")(page).getByRole("button"),
        "chip.open-skill": (page) => chipOf("/canvas")(page).getByRole("button"),
        "chip.open-diff": (page) => chipOf("Comment · backoff.ts:4-6")(page).getByRole("button"),
        "chip.open-page": (page) => chipOf("button.send")(page).getByRole("button"),
      },
    }),
  },
  {
    ...thread({ steps: STEPS }),
    ...chips({
      name: "chip-removable",
      doc: "In the composer.",
      steps: async (page) => {
        await type("Start from @backoff.ts")(page);
        await page.keyboard.press("Enter");
        await page.keyboard.type("and keep ");
        await paste(LOG)(page);
        await page.keyboard.type(" in mind.");
        await field(page).locator('[data-composer-chip="file"]').hover();
        await settle(page, 700);
      },
      actions: { "chip.remove": button("Remove backoff.ts"), "chip.remove-key": null },
    }),
  },
  {
    ...thread({ steps: STEPS }),
    ...chips({
      name: "chip-preview",
      steps: async (page) => {
        await type("Keep ")(page);
        await paste(LOG)(page);
        await page.keyboard.type(" in mind.");
        await field(page).locator('[data-composer-chip="clipboard"]').hover();
        await settle(page, 1200);
      },
      actions: { "chip.preview": (page) => field(page).locator('[data-composer-chip="clipboard"]') },
    }),
  },
  {
    ...thread({ steps: STEPS }),
    ...chips({
      name: "chip-selected",
      steps: async (page) => {
        await type("Start from @backoff.ts")(page);
        await page.keyboard.press("Enter");
        await page.keyboard.type("and cap it.");
        await page.keyboard.press("Meta+A");
        await settle(page);
      },
    }),
  },

  // Attachments
  {
    ...thread({ steps: STEPS }),
    ...files({
      name: "attachments",
      serve: attachments,
      steps: async (page) => {
        await pick("reconnects.png", "sidebar-right.png")(page);
        await field(page).click();
        await page.keyboard.type("Match these.");
        await button("Preview reconnects.png")(page).hover();
        await settle(page, 300);
      },
      actions: { "attachments.preview": button("Preview reconnects.png"), "attachments.remove": button("Remove reconnects.png") },
    }),
  },
  {
    ...thread({ turns: [turn("retry", 16, PROMPT, REPLY, { files: [image("reconnects.png")] })] }),
    ...files({ name: "attachments-loading", serve: (request) => (request.url().includes("/api/attachments") ? null : undefined) }),
  },
  {
    ...thread({ turns: [turn("retry", 16, PROMPT, REPLY, { files: [image("reconnects.png")] })] }),
    ...files({
      name: "attachments-failed",
      serve: (request) => (request.url().includes("/api/attachments") ? { status: 500, body: "" } : undefined),
      steps: (page) => settle(page),
    }),
  },
  {
    ...thread({ turns: [turn("retry", 16, PROMPT, REPLY, { files: [image("reconnects-old.png")] })] }),
    ...files({ name: "attachments-removed", serve: attachments, doc: "Its title reads Removed to save space.", steps: (page) => settle(page) }),
  },
  {
    ...going({
      inbox: [
        queued("q1", "Read these first.", {
          files: [{ path: "notes.pdf", name: "wake-notes.pdf", mime: "application/pdf", size: 88_000 }, image("reconnects.png")],
        }),
      ],
    }),
    ...files({
      name: "attachments-file",
      serve: attachments,
      doc: "A file that is no picture is its icon and name. In a queued message being edited, pictures stay blank: the composer never learns which chat holds them.",
      steps: async (page) => {
        await page.getByRole("list", { name: "Queued messages" }).getByText("Read these first.").hover();
        await button("Edit Queued Message")(page).first().click();
        await page.mouse.move(700, 500);
        await settle(page);
      },
    }),
  },
  {
    ...thread({ steps: STEPS }),
    ...files({
      name: "attachments-unreachable",
      serve: attachments,
      doc: "For files dropped from an app that keeps them to itself, such as a mail message.",
      steps: async (page) => {
        await page.evaluate(() => {
          window.nyteShell = new Proxy(window.nyteShell, { get: (shell, key) => (key === "pathForFile" ? () => "" : shell[key]) });
        });
        await pick("wake-notes.eml")(page);
      },
    }),
  },

  // Model picker
  {
    ...thread({ steps: STEPS, ...OPUS }),
    ...picker({
      name: "model-picker",
      steps: async (page) => {
        await openPicker(page);
        await model(/^Opus 5\.6/)(page).hover();
        await settle(page, 200);
      },
      actions: {
        "model-picker.search": (page) => page.getByLabel("Search models"),
        "model-picker.pick": model(/^Sonnet 5\.5/),
        "model-picker.edit": (page) => model(/^Opus 5\.6/)(page).locator("[data-row-edit]"),
        "model-picker.reset": (page) => model(/^Opus 5\.6/)(page).locator("[data-row-reset]"),
        "model-picker.manage": item("Manage Providers…"),
      },
    }),
  },
  {
    ...thread({ steps: STEPS, ...OPUS }),
    ...picker({
      name: "model-picker-no-match",
      steps: async (page) => {
        await openPicker(page);
        await page.keyboard.type("gemini");
        await settle(page);
      },
    }),
  },
  {
    ...thread({
      steps: STEPS,
      ...OPUS,
      watch: { "models.watch": { ...MANY_MODELS, providers: [{ ...MANY_MODELS.providers[0], configured: false, accounts: [] }, MANY_MODELS.providers[1]] } },
    }),
    ...picker({ name: "model-picker-not-connected", doc: "The chat's own model stays in the list after its provider is signed out.", steps: openPicker }),
  },
  {
    ...thread({
      steps: STEPS,
      watch: {
        "models.watch": {
          ...MANY_MODELS,
          default: {},
          listings: MANY_MODELS.providers.flatMap((one) => one.models.map((each) => ({ model: { provider: one.id, id: each.id }, hidden: true }))),
        },
      },
    }),
    ...picker({ name: "model-picker-all-hidden", steps: openPicker }),
  },
  {
    ...thread({
      steps: STEPS,
      watch: { "models.watch": { ...MANY_MODELS, default: {}, providers: MANY_MODELS.providers.map((one) => ({ ...one, configured: false, accounts: [] })) } },
    }),
    ...picker({ name: "model-picker-no-providers", steps: openPicker }),
  },
  {
    ...thread({ steps: STEPS, watch: { "models.watch": { ...MANY_MODELS, connected: false, default: {}, providers: [] } } }),
    ...picker({ name: "model-picker-no-models", steps: openPicker }),
  },
  {
    ...thread({
      steps: STEPS,
      watch: {
        "models.watch": {
          ...MANY_MODELS,
          default: {},
          providers: MANY_MODELS.providers.map((one) => ({ ...one, configured: false, accounts: [], models: [] })),
        },
      },
    }),
    ...picker({ name: "model-picker-add-provider", actions: { "model-picker.add-provider": inComposer("Add Provider") } }),
  },
  { ...thread({ steps: STEPS, watch: { "models.watch": undefined } }), ...picker({ name: "model-picker-loading" }) },

  // Model settings
  {
    ...thread({ steps: STEPS, ...OPUS }),
    ...settings({
      name: "model-settings",
      steps: editModel(/^Opus 5\.6/),
      actions: {
        "model-settings.effort": (page) => page.getByRole("menuitemradio", { name: "Extra High" }),
        "model-settings.mode": (page) => page.getByRole("menuitemcheckbox", { name: "Fast" }),
        "model-settings.reset": item("Reset to Default"),
        "model-settings.star": (page) => page.getByRole("menuitem", { name: "Star", exact: true }),
      },
    }),
  },
  {
    ...thread({ steps: STEPS, ...OPUS }),
    ...settings({
      name: "model-settings-starred",
      doc: "At its defaults there is nothing to reset. Only the modes a model has are listed.",
      steps: editModel(/^GPT-5\.9 Medium/),
    }),
  },
  { ...thread({ steps: STEPS, ...OPUS }), ...settings({ name: "model-settings-no-effort", doc: "One effort and no modes.", steps: editModel(/^Haiku 5/) }) },

  // Model card
  {
    ...thread({ steps: STEPS, ...OPUS }),
    ...picker({
      name: "model-picker-peek",
      steps: async (page) => {
        await openPicker(page);
        await model(/^Sonnet 5\.5/)(page).hover();
        await settle(page, 1200);
      },
      actions: { "model-picker.peek": model(/^Sonnet 5\.5/) },
    }),
  },
  {
    ...thread({ steps: STEPS, ...OPUS }),
    ...card({
      name: "model-card",
      steps: async (page) => {
        await openPicker(page);
        await model(/^Opus 5\.6/)(page).hover();
        await settle(page, 1200);
      },
      actions: { "model-card.card": (page) => page.getByText("1M context window").locator("..") },
    }),
  },
  {
    ...thread({ steps: STEPS, watch: { "models.watch": WITH_AGENTS }, header: { model: { provider: "claude-code", id: "opus-5.6" } } }),
    ...card({
      name: "model-card-own-reasoning",
      steps: async (page) => {
        await openPicker(page);
        await model(/^Sonnet 5\.5/)(page)
          .last()
          .hover();
        await settle(page, 1200);
      },
    }),
  },

  // Composer footer bar
  {
    ...thread({ steps: STEPS, header: { context: 62_000 } }),
    ...footer({
      name: "footer-bar",
      actions: {
        "footer-bar.branch": button("Branch: main"),
        "footer-bar.host": button("Host: Studio"),
        "footer-bar.context": (page) =>
          page
            .locator("[data-composer-footer]")
            .getByText(/% used/)
            .locator(".."),
      },
    }),
  },
  { ...thread({ steps: STEPS, header: { context: 171_000 } }), ...footer({ name: "footer-bar-warning", doc: "From 80%." }) },
  {
    ...thread({ steps: STEPS, watch: { "git.watch": { cursor: "1", files: [], repository: { root: NYTE, head: "91be03d5a77c" } } } }),
    ...footer({ name: "footer-bar-detached" }),
  },
  {
    ...thread({ steps: STEPS, watch: { "git.watch": { cursor: "1", files: [] } } }),
    ...footer({ name: "footer-bar-no-repository", doc: "No branch without a repository, and no meter until the chat has used the model." }),
  },

  // Branch menu
  {
    ...thread({ steps: STEPS }),
    ...branchMenu({
      name: "branch-menu",
      steps: openBranches,
      actions: {
        "branch-menu.pick": branchItem("sidebar-edges"),
        "branch-menu.new-branch": item("New Branch…"),
        "branch-menu.copy-name": item("Copy Branch Name"),
      },
    }),
  },
  { ...thread({ steps: STEPS, call: { "git.refs": undefined } }), ...branchMenu({ name: "branch-menu-loading", steps: openBranches }) },
  { ...thread({ steps: STEPS, call: { "git.refs": { error: "not a git repository" } } }), ...branchMenu({ name: "branch-menu-error", steps: openBranches }) },
  {
    ...thread({ steps: STEPS, watch: { "git.watch": { cursor: "1", files: [], repository: { root: NYTE, head: "91be03d5a77c" } } } }),
    ...branchMenu({ name: "branch-menu-detached", steps: openBranches, actions: { "branch-menu.copy-hash": item("Copy Commit Hash") } }),
  },
  {
    ...thread({ steps: STEPS }),
    ...branchMenu({
      name: "branch-menu-switch-refused",
      steps: async (page) => {
        await deny("git.checkout", "conflict", "error: Your local changes to the following files would be overwritten by checkout:\n\tREADME.md")(page);
        await openBranches(page);
        await branchItem("sidebar-edges")(page).click();
        await settle(page, 700);
      },
    }),
  },
  {
    ...thread({ steps: STEPS }),
    ...branchMenu({
      name: "branch-menu-untrusted",
      steps: async (page) => {
        await deny("git.checkout", "denied", "This folder is not trusted.")(page);
        await openBranches(page);
        await branchItem("sidebar-edges")(page).click();
        await settle(page, 700);
      },
    }),
  },
  {
    ...fresh(),
    ...branchMenu({
      name: "branch-menu-new-worktree",
      doc: "In a new chat. The branch picked is the one the worktree starts from.",
      steps: async (page) => {
        await openBranches(page);
        await page.getByRole("menuitemcheckbox", { name: "New Worktree" }).click();
        await settle(page);
      },
      actions: { "branch-menu.new-worktree": (page) => page.getByRole("menuitemcheckbox", { name: "New Worktree" }) },
    }),
  },

  // New Branch dialog
  {
    ...thread({ steps: STEPS }),
    ...newBranch({
      name: "new-branch",
      steps: async (page) => {
        await openNewBranch(page);
        await page.keyboard.type("reconnect-backoff");
        await settle(page);
      },
      actions: {
        "new-branch.name": (page) => page.getByRole("dialog").getByRole("textbox"),
        "new-branch.create": button("Create Branch"),
        "new-branch.cancel": button("Cancel"),
      },
    }),
  },
  { ...thread({ steps: STEPS }), ...newBranch({ name: "new-branch-empty", steps: openNewBranch }) },
  {
    ...thread({ steps: STEPS }),
    ...newBranch({
      name: "new-branch-creating",
      doc: "It can't be closed until Git answers.",
      steps: async (page) => {
        await openNewBranch(page);
        await page.keyboard.type("reconnect-backoff");
        await page.keyboard.press("Enter");
        await settle(page);
      },
    }),
  },
  {
    ...thread({ steps: STEPS }),
    ...newBranch({
      name: "new-branch-error",
      steps: async (page) => {
        await deny("git.branch", "conflict", "a branch named 'main' already exists")(page);
        await openNewBranch(page);
        await page.keyboard.type("main");
        await page.keyboard.press("Enter");
        await settle(page);
      },
    }),
  },

  // Host menu
  {
    ...thread({ steps: STEPS }),
    ...host({
      name: "host-menu",
      doc: "The only choice, and picking it changes nothing.",
      steps: async (page) => {
        await button("Host: Studio")(page).click();
        await settle(page);
      },
      actions: { "host-menu.machine": (page) => page.getByRole("menuitemradio", { name: "Studio" }) },
    }),
  },
  {
    ...thread({ steps: STEPS, state: { kind: "connecting" } }),
    ...host({
      name: "host-menu-unknown",
      doc: "Before the server has said its name.",
      steps: async (page) => {
        await button("Host: This Mac")(page).click();
        await settle(page);
      },
    }),
  },
];
