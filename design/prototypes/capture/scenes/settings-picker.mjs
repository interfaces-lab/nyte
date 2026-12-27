import { ADDABLE, ANTHROPIC, CLAUDE_CODE, CLAUDE_MODELS, CODEX, main, settingsServer, VIEW } from "../samples/settings.mjs";

const at = (name) => `desktop-settings/${name}`;
const PICKER = at("Model picker");
const OPTIONS = at("Model options submenu");
const CARD = at("Model preview card");
const SAVED = "nyte:model-settings:v1";
const changed = { [SAVED]: { "openai-codex/gpt-5.6-sol": { thinking: "xhigh", fast: true } } };
const view = (rest) => settingsServer({ watch: { "models.watch": { ...VIEW, ...rest } } });
const signedOut = { ...ANTHROPIC, configured: false, accounts: [] };

/** The model button. Its description names the model. */
const trigger = (page) => page.locator('button[aria-description^="Model:"]').first();
const menu = (page) => page.getByRole("menu").first();
const model = (name) => (page) => menu(page).getByRole("menuitem", { name: new RegExp(`^${name}`, "u") }).last();
const inRow = (name, part) => (page) => model(name)(page).locator(`[data-row-${part}]`);
const search = (page) => page.getByLabel("Search models");
const option = (role, name) => (page) => page.getByRole(role, { name, exact: true });

const open = async (page) => {
  await trigger(page).click();
  await page.waitForTimeout(200);
};
const find = (words) => async (page) => {
  await open(page);
  await search(page).fill(words);
};
const pointAt = (name) => async (page) => {
  await open(page);
  await model(name)(page).hover();
  await page.waitForTimeout(100);
};
const edit = (name) => async (page) => {
  await pointAt(name)(page);
  await inRow(name, "edit")(page).click();
  await page.waitForTimeout(300);
};
const peek = (name) => async (page) => {
  await pointAt(name)(page);
  await page.waitForTimeout(900);
};

export default [
  main("settings-model-picker", {
    surface: PICKER,
    doc: "Right arrow opens Edit on the highlighted row, and Return chooses it. Escape or a click outside closes the menu.",
    steps: pointAt("Sonnet 5.5"),
    actions: {
      "model-picker.trigger": trigger,
      "model-picker.search": search,
      "model-picker.pick": model("GPT-5.6 Sol"),
      "model-picker.edit": inRow("Sonnet 5.5", "edit"),
      "model-picker.edit-key": null,
      "model-picker.peek": model("Sonnet 5.5"),
      "model-picker.manage-providers": (page) => menu(page).getByRole("menuitem", { name: "Manage Providers…" }),
      "model-picker.close": null,
    },
  }),
  main("settings-model-picker-closed", { surface: PICKER, actions: { "model-picker.trigger": trigger } }),
  main("settings-model-picker-changed", {
    surface: PICKER,
    doc: "The highlighted row's effort or modes differ from the default, so it shows a reset mark.",
    storage: changed,
    steps: pointAt("GPT-5.6 Sol"),
    actions: { "model-picker.reset-row": inRow("GPT-5.6 Sol", "reset"), "model-picker.edit": inRow("GPT-5.6 Sol", "edit") },
  }),
  main("settings-model-picker-no-model", { surface: PICKER, server: view({ default: {} }), actions: { "model-picker.trigger": trigger } }),
  main("settings-model-picker-loading", { surface: PICKER, server: settingsServer({ watch: { "models.watch": undefined } }), actions: {} }),
  main("settings-model-picker-disabled", {
    surface: PICKER,
    doc: "Off while a message is sent.",
    steps: async (page) => {
      await page.locator('[contenteditable="true"]').last().click();
      await page.keyboard.type("Cap the wait at 20 seconds");
      await page.keyboard.press("Enter");
      await page.waitForTimeout(300);
    },
    actions: {},
  }),
  main("settings-model-picker-no-providers", {
    surface: PICKER,
    doc: "No provider has a model.",
    server: view({ default: {}, listings: [], providers: ADDABLE }),
    actions: { "model-picker.add-provider": (page) => page.getByRole("button", { name: "Add Provider", exact: true }) },
  }),
  main("settings-model-picker-one-provider", { surface: PICKER, doc: "One group, so its name is hidden.", server: view({ listings: [], providers: [ANTHROPIC] }), steps: open, actions: {} }),
  main("settings-model-picker-disconnected", {
    surface: PICKER,
    doc: "The chat's model belongs to a provider that was signed out.",
    server: view({ listings: [], providers: [signedOut, CODEX] }),
    steps: open,
    actions: {},
  }),
  main("settings-model-picker-search", { surface: PICKER, steps: find("gpt"), actions: { "model-picker.search": search } }),
  main("settings-model-picker-no-match", { surface: PICKER, steps: find("printer"), actions: {} }),
  main("settings-model-picker-hidden", {
    surface: PICKER,
    server: view({ default: {}, providers: [ANTHROPIC], listings: CLAUDE_MODELS.map(({ id }) => ({ model: { provider: "anthropic", id }, hidden: true })) }),
    steps: open,
    actions: {},
  }),
  main("settings-model-picker-none-connected", { surface: PICKER, server: view({ default: {}, listings: [], providers: [signedOut] }), steps: open, actions: {} }),
  main("settings-model-picker-offline", { surface: PICKER, doc: "The server can't reach the engine that lists models.", server: view({ connected: false, default: {}, listings: [], providers: [] }), steps: open, actions: {} }),

  main("settings-model-options", {
    surface: OPTIONS,
    steps: edit("GPT-5.6 Sol"),
    actions: {
      "model-options.effort": option("menuitemradio", "Extra High"),
      "model-options.fast": option("menuitemcheckbox", "Fast"),
      "model-options.daybreak": option("menuitemcheckbox", "Daybreak"),
      "model-options.ultracode": option("menuitemcheckbox", "Ultracode"),
      "model-options.reset": option("menuitem", "Reset to Default"),
      "model-options.star": option("menuitem", "Star"),
    },
  }),
  main("settings-model-options-changed", { surface: OPTIONS, storage: changed, steps: edit("GPT-5.6 Sol"), actions: { "model-options.reset": option("menuitem", "Reset to Default") } }),
  main("settings-model-options-starred", { surface: OPTIONS, doc: "Already starred, and it offers one mode.", steps: edit("Opus 5.6"), actions: { "model-options.star": option("menuitem", "Unstar") } }),
  main("settings-model-options-no-modes", { surface: OPTIONS, steps: edit("Sonnet 5.5"), actions: {} }),
  main("settings-model-options-no-effort", { surface: OPTIONS, doc: "A harness sets its own effort.", steps: edit("Sonnet$"), actions: {} }),

  main("settings-model-card", { surface: CARD, steps: peek("Sonnet 5.5"), actions: { "model-card.view": model("Sonnet 5.5") } }),
  main("settings-model-card-no-limit", {
    surface: CARD,
    doc: "The provider reports no plan limit.",
    server: view({ providers: [{ ...ANTHROPIC, limits: undefined }, CODEX] }),
    steps: peek("Sonnet 5.5"),
    actions: {},
  }),
  main("settings-model-card-harness", { surface: CARD, server: view({ providers: [ANTHROPIC, CLAUDE_CODE] }), steps: peek("Sonnet$"), actions: {} }),
];
