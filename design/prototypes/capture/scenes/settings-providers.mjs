import { ADDABLE, ANTHROPIC, ANTIGRAVITY, broken, button, CLAUDE_CODE, CODEX, CODEX_CLI, DROID, inTurn, LOCAL, MANY_MODELS, menuitem, prepared, SETTINGS, settingsPage, settingsServer, VIEW, webSearch } from "../samples/settings.mjs";

const models = settingsPage("models");
const at = (name) => `desktop-settings/${name}`;
const PAGE = at("Models settings page");
const ROW = at("Provider row");
const PANEL = at("Provider sign-in panel");

const view = (rest) => settingsServer({ watch: { "models.watch": { ...VIEW, ...rest } } });
const withSettings = (settings) => settingsServer({ watch: { "settings.watch": { settings, sections: [] } } });
const rest = SETTINGS.filter((one) => !one.id.startsWith("web.search"));

/** A provider's row, by its name. */
const provider = (name) => (page) => page.getByRole("region", { name: "Providers" }).locator("div > div").filter({ has: page.getByText(name, { exact: true }) }).last();
const connection = (name) => (page) => page.getByRole("button", { name: `${name}: Connected` });
const modelsOf = (name) => (page) => page.getByRole("button", { name: `Models for ${name}` });
const connect = (name) => (page) => page.getByRole("button", { name: `Connect Provider ${name}` });
const field = (name) => (page) => page.getByRole("textbox", { name, exact: true });

const footer = (hint) => (page) => page.locator('[data-slot="command-footer"]').locator("> span").filter({ hasText: hint });

/** Picks a provider in the Add Provider dialog. */
const add = async (page, name) => {
  await button("Add Provider…")(page).click();
  await page.getByRole("option", { name: new RegExp(`^${name}`, "u") }).first().click();
  await page.waitForTimeout(250);
  await page.mouse.move(520, 620);
};

const anthropicMenu = (page) => connection("Anthropic")(page).click();
const PASTE = { type: "paste", message: "If the browser can't reach this machine, paste the URL it ended on", placeholder: "http://localhost:53692/callback?code=…" };
const OPEN = { type: "open", url: "https://claude.ai/oauth/authorize?client_id=sample" };

/** Antigravity's sign-in, answered with these steps. */
const signIn = (name, steps, more = {}) =>
  models(name, {
    surface: PANEL,
    server: settingsServer({ watch: { "accounts.login": inTurn(...steps) }, ...(more.call === undefined ? {} : { call: more.call }) }),
    ...prepared(async (page) => {
      await page.getByRole("button", { name: "Sign In to Antigravity" }).click();
      await page.waitForTimeout(200);
      await page.mouse.move(520, 30);
      await more.steps?.(page);
    }),
    ...(more.doc === undefined ? {} : { doc: more.doc }),
    actions: more.actions ?? {},
  });
const GOOGLE = { type: "open", url: "https://accounts.google.com/o/oauth2/auth?client_id=sample" };

export default [
  models("settings-models", {
    surface: PAGE,
    actions: {
      "models.add-provider": button("Add Provider…"),
      "models.provider": provider("Anthropic"),
      "models.search-provider": (page) => page.getByRole("combobox", { name: "Web search provider" }),
      "models.search-key": button("Change Key…"),
      "models.secrets": button("Manage…"),
    },
  }),
  models("settings-models-loading", { surface: PAGE, doc: "Before the model list arrives. No heading or progress shows.", server: settingsServer({ watch: { "models.watch": undefined }, call: { "secrets.list": undefined } }), actions: {} }),
  models("settings-models-error", { surface: PAGE, doc: "There is no button to try again.", ...prepared(undefined, { "models.watch": broken("The host stopped answering.") }), actions: {} }),
  models("settings-models-problems", {
    surface: PAGE,
    server: view({ problems: [{ provider: "studio", message: "models.json gives it no base URL." }, { message: "models.json has a comma missing on line 12." }] }),
    actions: {},
  }),
  models("settings-models-none", { surface: PAGE, server: view({ providers: ADDABLE }), actions: { "models.add-provider": button("Add Provider…") } }),
  models("settings-models-all-added", { surface: PAGE, server: view({ providers: [ANTHROPIC, CODEX] }), actions: {} }),
  models("settings-models-search-unkeyed", { surface: PAGE, server: withSettings([...rest, ...webSearch("tavily")]), actions: { "models.search-key": button("Add Key…") } }),
  models("settings-models-search-hidden", {
    surface: PAGE,
    doc: "The server declares no search provider.",
    server: settingsServer({ watch: { "settings.watch": { settings: rest, sections: [] } }, call: { "secrets.list": { secrets: [] } } }),
    actions: {},
  }),
  models("settings-models-search-menu", {
    surface: PAGE,
    steps: (page) => page.getByRole("combobox", { name: "Web search provider" }).click(),
    actions: { "models.search-provider": (page) => page.getByRole("combobox", { name: "Web search provider" }) },
  }),

  models("settings-provider-row", {
    surface: ROW,
    doc: "Connected providers first, then harnesses and ACP agents.",
    actions: {
      "provider.connection": connection("Anthropic"),
      "provider.models": modelsOf("Anthropic"),
      "provider.use": (page) => page.getByRole("switch", { name: "Use Claude Code" }),
      "provider.connect": (page) => page.getByRole("button", { name: "Sign In to Antigravity" }),
    },
  }),
  models("settings-provider-row-kinds", {
    surface: ROW,
    doc: "From models.json, a harness with no models yet, one switched off, and an agent that signs in from its own app.",
    server: view({ disabled: ["claude-code"], providers: [LOCAL, CLAUDE_CODE, CODEX_CLI, DROID] }),
    actions: {},
  }),
  models("settings-provider-row-adding", {
    surface: ROW,
    doc: "Just picked in Add Provider. Cancel puts it back in the dialog.",
    steps: (page) => add(page, "OpenRouter"),
    actions: { "provider.connect-menu": connect("OpenRouter"), "provider.cancel-adding": (page) => page.getByRole("button", { name: "Cancel adding OpenRouter" }) },
  }),
  models("settings-provider-row-single", { surface: ROW, doc: "One sign-in method, so the button starts it with no menu.", steps: (page) => add(page, "GitHub Copilot"), actions: { "provider.connect": connect("GitHub Copilot") } }),
  models("settings-provider-row-recommended", { surface: ROW, steps: (page) => add(page, "OpenCode Go"), actions: { "provider.connect": connect("OpenCode Go") } }),
  models("settings-provider-row-waiting", {
    surface: ROW,
    doc: "The browser is open. Cancel ends the sign-in at once, so Cancelling is never seen.",
    server: settingsServer({ watch: { "accounts.login": GOOGLE } }),
    steps: (page) => page.getByRole("button", { name: "Sign In to Antigravity" }).click(),
    actions: { "provider.cancel-sign-in": button("Cancel") },
  }),

  models("settings-provider-menu", {
    surface: at("Provider connection menu"),
    steps: anthropicMenu,
    actions: {
      "provider-menu.rename": menuitem("Rename Account…"),
      "provider-menu.add-sign-in": menuitem("Sign In"),
      "provider-menu.add-key": menuitem("Add API Key…"),
      "provider-menu.disconnect": menuitem("Disconnect Provider"),
    },
  }),
  models("settings-provider-menu-accounts", {
    surface: at("Provider connection menu"),
    steps: (page) => connection("OpenAI Codex")(page).click(),
    actions: {
      "provider-menu.account": (page) => page.getByRole("menuitemradio", { name: "studio@example.com" }),
      "provider-menu.add-sign-in": menuitem("Sign In with ChatGPT Plus or Pro"),
      "provider-menu.disconnect": menuitem("Remove Account"),
    },
  }),
  models("settings-provider-menu-agent", {
    surface: at("Provider connection menu"),
    server: view({ providers: [...VIEW.providers.filter((one) => one !== ANTIGRAVITY), { ...ANTIGRAVITY, configured: true, accounts: [{ id: "a", label: "sam@example.com", method: "oauth", active: true }], models: [{ id: "gemini-3-pro", name: "Gemini 3 Pro" }] }] }),
    steps: (page) => connection("Antigravity")(page).click(),
    actions: { "provider-menu.disconnect": menuitem("Sign Out") },
  }),
  models("settings-provider-menu-loading", {
    surface: at("Provider connection menu"),
    doc: "Signing out. There is no confirmation.",
    steps: async (page) => {
      await anthropicMenu(page);
      await menuitem("Disconnect Provider")(page).click();
      await page.mouse.move(520, 30);
    },
    actions: {},
  }),

  models("settings-connect-menu", {
    surface: at("Connect Provider menu"),
    steps: async (page) => {
      await add(page, "OpenRouter");
      await connect("OpenRouter")(page).click();
    },
    actions: { "connect-menu.sign-in": menuitem("Sign In"), "connect-menu.add-key": menuitem("Add API Key…") },
  }),

  signIn("settings-sign-in", [GOOGLE], { actions: { "sign-in.open-page": (page) => page.getByRole("link", { name: "Open accounts.google.com" }) } }),
  signIn("settings-sign-in-code", [GOOGLE, { type: "paste" }], {
    doc: "A provider that sends its own instructions replaces this sentence.",
    actions: { "sign-in.open-page": (page) => page.getByRole("link", { name: "Open accounts.google.com" }), "sign-in.code": field("Code or address"), "sign-in.finish": button("Finish Sign-In") },
  }),
  signIn("settings-sign-in-code-sending", [OPEN, PASTE], {
    steps: async (page) => {
      await field(PASTE.message)(page).fill("http://localhost:53692/callback?code=9f31c2");
      await button("Finish Sign-In")(page).click();
    },
    actions: { "sign-in.code": field(PASTE.message) },
  }),
  signIn("settings-sign-in-finishing", [GOOGLE, { type: "paste" }], {
    call: { "accounts.answer": {} },
    steps: async (page) => {
      await field("Code or address")(page).fill("4/0AVG7fiR");
      await button("Finish Sign-In")(page).click();
    },
  }),
  signIn("settings-sign-in-device", [{ type: "open", url: "https://auth.openai.com/codex/device", code: "QKRT-7M2X", message: "Open the page, sign in to ChatGPT and enter this code." }], {
    actions: { "sign-in.device-link": (page) => page.getByRole("link", { name: "auth.openai.com/codex/device" }), "sign-in.copy-code": button("Copy Sign-In Code") },
  }),
  signIn("settings-sign-in-device-copied", [{ type: "open", url: "https://auth.openai.com/codex/device", code: "QKRT-7M2X" }], {
    steps: async (page) => {
      await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => Promise.resolve() } }));
      await button("Copy Sign-In Code")(page).click();
    },
    actions: { "sign-in.copy-code": button("Copy Sign-In Code") },
  }),
  signIn("settings-sign-in-device-copy-failed", [{ type: "open", url: "https://auth.openai.com/codex/device", code: "QKRT-7M2X" }], {
    steps: async (page) => {
      await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => Promise.reject(new Error("denied")) } }));
      await button("Copy Sign-In Code")(page).click();
    },
  }),
  signIn("settings-sign-in-choice", [{ type: "choose", options: [{ id: "work", label: "Work Account" }, { id: "personal", label: "Personal Account" }] }], {
    actions: { "sign-in.choice": button("Work Account") },
  }),
  signIn("settings-sign-in-prompt", [{ type: "paste", message: "Name of your Google Cloud project", placeholder: "my-project" }], {
    actions: { "sign-in.prompt": field("Name of your Google Cloud project"), "sign-in.continue": button("Continue") },
  }),
  signIn("settings-sign-in-secret", [{ type: "paste", message: "One-time password", secret: true }], {
    steps: async (page) => {
      await field("One-time password")(page).fill("493 027");
      await button("Show secret")(page).click();
    },
    actions: { "sign-in.reveal": button("Show secret"), "sign-in.continue": button("Continue") },
  }),

  models("settings-api-key", {
    surface: at("API key form"),
    steps: (page) => add(page, "OpenAI"),
    actions: { "api-key.field": field("API key"), "api-key.reveal": button("Show API key"), "api-key.save": button("Save API Key"), "api-key.cancel": button("Cancel") },
  }),
  models("settings-api-key-shown", {
    surface: at("API key form"),
    steps: async (page) => {
      await add(page, "OpenAI");
      await field("API key")(page).fill("sk-sample-0000-0000");
      await button("Show API key")(page).click();
    },
    actions: { "api-key.reveal": button("Show API key"), "api-key.save": button("Save API Key") },
  }),
  models("settings-api-key-saving", {
    surface: at("API key form"),
    steps: async (page) => {
      await add(page, "OpenAI");
      await field("API key")(page).fill("sk-sample-0000-0000");
      await button("Save API Key")(page).click();
    },
    actions: {},
  }),

  models("settings-rename-account", {
    surface: at("Rename account form"),
    steps: async (page) => {
      await anthropicMenu(page);
      await menuitem("Rename Account…")(page).click();
    },
    actions: { "rename-account.field": field("Anthropic account name"), "rename-account.save": button("Save"), "rename-account.cancel": button("Cancel") },
  }),
  models("settings-rename-account-saving", {
    surface: at("Rename account form"),
    steps: async (page) => {
      await anthropicMenu(page);
      await menuitem("Rename Account…")(page).click();
      await field("Anthropic account name")(page).fill("Studio");
      await button("Save")(page).click();
    },
    actions: {},
  }),

  models("settings-provider-models", {
    surface: at("Provider models panel"),
    steps: async (page) => {
      await modelsOf("Anthropic")(page).click();
      await page.mouse.move(520, 30);
    },
    actions: {
      "provider-models.toggle-all": button("Show All"),
      "provider-models.star": button("Star Sonnet 5.5"),
      "provider-models.show": (page) => page.getByRole("switch", { name: "Show Sonnet 5.5" }),
    },
  }),
  models("settings-provider-models-filter", {
    surface: at("Provider models panel"),
    height: 900,
    server: view({ providers: [MANY_MODELS] }),
    steps: async (page) => {
      await modelsOf("OpenRouter")(page).click();
      await page.mouse.move(520, 30);
    },
    actions: { "provider-models.filter": (page) => page.getByLabel("Filter OpenRouter models"), "provider-models.toggle-all": button("Hide All") },
  }),
  models("settings-provider-models-no-match", {
    surface: at("Provider models panel"),
    doc: "A filter with no matches leaves the list blank, with no message.",
    server: view({ providers: [MANY_MODELS] }),
    steps: async (page) => {
      await modelsOf("OpenRouter")(page).click();
      await page.getByLabel("Filter OpenRouter models").fill("whisper");
    },
    actions: { "provider-models.filter": (page) => page.getByLabel("Filter OpenRouter models") },
  }),
  models("settings-provider-models-harness", {
    surface: at("Provider models panel"),
    doc: "A harness doesn't say its context size.",
    steps: async (page) => {
      await modelsOf("Claude Code")(page).click();
      await page.mouse.move(520, 30);
    },
    actions: { "provider-models.toggle-all": button("Hide All") },
  }),

  models("settings-add-provider", {
    surface: at("Add Provider dialog"),
    steps: (page) => button("Add Provider…")(page).click(),
    actions: {
      "add-provider.search": (page) => page.getByLabel("Search providers"),
      "add-provider.pick": (page) => page.getByRole("option", { name: /^OpenCode Go/u }),
      "add-provider.move": footer("Navigate"),
      "add-provider.close": footer("Close"),
    },
  }),
  models("settings-add-provider-search", {
    surface: at("Add Provider dialog"),
    steps: async (page) => {
      await button("Add Provider…")(page).click();
      await page.getByLabel("Search providers").fill("ai");
    },
    actions: { "add-provider.search": (page) => page.getByLabel("Search providers") },
  }),
  models("settings-add-provider-no-match", {
    surface: at("Add Provider dialog"),
    doc: "With every provider added the button is off, so “Every provider is added.” shows only if the last one connects while this is open.",
    steps: async (page) => {
      await button("Add Provider…")(page).click();
      await page.getByLabel("Search providers").fill("printer");
    },
    actions: {},
  }),

  models("settings-search-key", {
    surface: at("Web search key dialog"),
    server: withSettings([...rest, ...webSearch("tavily")]),
    steps: (page) => button("Add Key…")(page).click(),
    actions: { "search-key.field": field("Tavily API key"), "search-key.reveal": button("Show Tavily API key"), "search-key.save": button("Save") },
  }),
  models("settings-search-key-saved", {
    surface: at("Web search key dialog"),
    doc: "Remove deletes the key at once.",
    steps: (page) => button("Change Key…")(page).click(),
    actions: { "search-key.field": field("Exa API key"), "search-key.save": button("Save"), "search-key.remove": button("Remove") },
  }),

  models("settings-secrets", {
    surface: at("Saved Secrets dialog"),
    steps: (page) => button("Manage…")(page).click(),
    actions: { "secrets.remove": button("Remove NPM_TOKEN") },
  }),
  models("settings-secrets-removing", {
    surface: at("Saved Secrets dialog"),
    doc: "Remove asks nothing first. Every trash button is off until it is done.",
    steps: async (page) => {
      await button("Manage…")(page).click();
      await button("Remove NPM_TOKEN")(page).click();
    },
    actions: {},
  }),
  models("settings-secrets-empty", { surface: at("Saved Secrets dialog"), server: settingsServer({ call: { "secrets.list": { secrets: [] } } }), steps: (page) => button("Manage…")(page).click(), actions: {} }),
  models("settings-secrets-loading", { surface: at("Saved Secrets dialog"), server: settingsServer({ call: { "secrets.list": undefined } }), steps: (page) => button("Manage…")(page).click(), actions: {} }),
];
