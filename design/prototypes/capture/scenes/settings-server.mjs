import { boxButton, broken, button, confirm, DEVICES, macWith, messageBox, PAIRING, prepared, REQUEST, row, sendNext, SERVER, settingsPage, settingsServer, TAILNET, thenLater, web } from "../samples/settings.mjs";

const server = settingsPage("server");
const at = (name) => `desktop-settings/${name}`;
const PAGE = at("Nyte Server settings page");
const PAIR = at("Pair a Device dialog");
const QUESTION = at("Server interruption question");
const tall = { height: 900 };
const watch = (rest) => settingsServer({ watch: rest });
const tailnet = (rest) => watch({ "server.tailscale.watch": { ...TAILNET, ...rest } });
const signedOut = { login_name: undefined, address: undefined, dns_name: undefined, https: "pending" };
const connecting = (rest = {}) => ({ ...watch({}), state: { kind: "connecting" }, ...rest });
const dialog = (name) => (page) => page.getByRole("dialog").getByRole("button", { name, exact: true });
const pair = async (page) => {
  await button("Pair Device…")(page).click();
  await page.waitForTimeout(200);
};
const asking = { until: PAIRING.until, requests: [REQUEST] };

const tailscale = (name, status, { doc, actions = {}, ...rest } = {}) => server(`settings-server-tailscale-${name}`, { surface: PAGE, ...(doc === undefined ? {} : { doc }), server: tailnet(status), actions, ...rest });

const question = (name, box, doc) => ({
  name: `settings-server-question-${name}`,
  surface: QUESTION,
  width: 420,
  height: 340,
  doc: doc ?? "A macOS message box, drawn from its text in main/server-question.ts.",
  markup: messageBox(box),
  actions: { "server-question.confirm": boxButton(box.buttons[0]), "server-question.cancel": boxButton("Cancel") },
});
const SAFE = "Chats pick up where they left off once it starts again.";

export default [
  server("settings-server", {
    surface: PAGE,
    ...tall,
    doc: "Taller than the window opens, so every row shows.",
    actions: {
      "server.details": button("Server Details"),
      "server.restart": button("Restart…"),
      "server.stop": button("Stop…"),
      "server.name": (page) => page.getByRole("textbox", { name: "Name", exact: true }),
      "server.copy-address": (page) => row(page, "Remote address").getByRole("button").first(),
      "server.pair": button("Pair Device…"),
      "server.tailscale-sign-out": button("Sign Out…"),
      "server.tailscale-serve": (page) => page.getByRole("switch", { name: "Serve over Tailscale" }),
      "server.unpair": button("Unpair…"),
      "server.awake": (page) => page.getByRole("combobox", { name: "Keep the Mac awake" }),
      "server.snapshots": (page) => page.getByRole("combobox", { name: "Keep run snapshots for" }),
      "server.inline-ui": (page) => page.getByRole("switch", { name: "Inline UI in replies" }),
    },
  }),
  server("settings-server-update", { surface: PAGE, bridge: macWith({ getServerUpdate: { kind: "available" } }), actions: { "server.update": button("Update Server…") } }),
  server("settings-server-starting", { surface: PAGE, server: connecting(), actions: {} }),
  server("settings-server-restarting", { surface: PAGE, bridge: macWith({ getServerUpdate: { kind: "restarting" } }), actions: {} }),
  server("settings-server-stopped", { surface: PAGE, server: connecting(), bridge: macWith({ findServer: {} }), actions: { "server.start": button("Start") } }),
  server("settings-server-web", { surface: PAGE, doc: "In a browser the server can't be restarted or stopped.", bridge: web, actions: {} }),
  server("settings-server-copied", {
    surface: PAGE,
    steps: async (page) => {
      await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => Promise.resolve() } }));
      await row(page, "Remote address").getByRole("button").first().click();
    },
    actions: { "server.copy-address": (page) => row(page, "Remote address").getByRole("button").first() },
  }),
  server("settings-server-awake-menu", {
    surface: PAGE,
    ...tall,
    steps: (page) => page.getByRole("combobox", { name: "Keep the Mac awake" }).click(),
    actions: { "server.awake": (page) => page.getByRole("combobox", { name: "Keep the Mac awake" }) },
  }),
  server("settings-server-snapshots-menu", {
    surface: PAGE,
    ...tall,
    steps: (page) => page.getByRole("combobox", { name: "Keep run snapshots for" }).click(),
    actions: { "server.snapshots": (page) => page.getByRole("combobox", { name: "Keep run snapshots for" }) },
  }),
  tailscale("off", { enabled: false, state: "disabled", ...signedOut }, { actions: { "server.tailscale-serve": (page) => page.getByRole("switch", { name: "Serve over Tailscale" }) } }),
  tailscale("starting", { state: "starting", ...signedOut }),
  tailscale("needs-login", { state: "needs_login", ...signedOut }, { doc: "Before Tailscale gives a sign-in page." }),
  tailscale("finish-login", { state: "needs_login", ...signedOut, auth_url: "https://login.tailscale.com/a/sample" }, { actions: { "server.tailscale-sign-in": button("Sign In…") } }),
  tailscale("running", { login_name: undefined }, { doc: "On the tailnet with no account name known." }),
  tailscale("stopped", { state: "stopped", ...signedOut, error: "The Tailscale key expired." }),
  tailscale("pending", { https: "pending", address: undefined }, { doc: "Signed in, waiting for a certificate." }),
  tailscale("no-certificate", { https: "unavailable", address: undefined }),
  server("settings-server-tailscale-error", { surface: PAGE, ...prepared(undefined, { "server.tailscale.watch": broken("Tailscale didn't answer.") }), actions: {} }),
  server("settings-server-devices-none", { surface: PAGE, server: watch({ "server.pairing.watch": { devices: [] } }), actions: {} }),
  server("settings-server-devices-loading", { surface: PAGE, server: watch({ "server.pairing.watch": undefined }), actions: {} }),
  server("settings-server-devices-error", { surface: PAGE, ...prepared(undefined, { "server.pairing.watch": broken("The paired devices couldn't be read.") }), actions: {} }),
  server("settings-server-devices-many", { surface: PAGE, doc: "One device with two connections.", server: watch({ "server.pairing.watch": { devices: [{ ...DEVICES[0], connected: 2 }] } }), actions: { "server.unpair": button("Unpair…") } }),

  server("settings-server-details", {
    surface: at("Server Details popover"),
    steps: (page) => button("Server Details")(page).click(),
    actions: { "server-details.fact": (page) => page.locator("dl"), "server-details.close": null },
  }),
  server("settings-server-details-developer", {
    surface: at("Server Details popover"),
    doc: "With Developer mode on.",
    storage: { "nyte.desktop.code.developer-mode.v1": true },
    server: { ...watch({}), state: { kind: "open", server: { ...SERVER, revision: 10 }, fit: "fits" } },
    steps: (page) => button("Server Details")(page).click(),
    actions: { "server-details.fact": (page) => page.locator("dl") },
  }),
  server("settings-server-details-unknown", {
    surface: at("Server Details popover"),
    doc: "Developer mode while the page is still reaching the server.",
    storage: { "nyte.desktop.code.developer-mode.v1": true },
    server: connecting({ watch: { ...watch({ "server.watch": undefined }).watch } }),
    bridge: macWith({ findServer: { running: {} } }),
    steps: (page) => button("Server Details")(page).click(),
    actions: {},
  }),

  question("restart", { message: "Restart the Nyte server?", detail: SAFE, buttons: ["Restart Server", "Cancel"], defaultId: 0 }),
  question("update", { message: "Update the Nyte server?", detail: SAFE, buttons: ["Update Server", "Cancel"], defaultId: 0 }),
  question(
    "stop",
    { warning: true, message: "Stop the Nyte server?", detail: "Your unsaved changes in backoff.ts will be lost. This stops 1 Claude Code chat, 2 subagents and the dev terminal. Other chats pick up where they left off.", buttons: ["Stop Server", "Cancel"], defaultId: 1 },
    "Restart and Update warn the same way when work would be lost. Cancel is the default.",
  ),
  question(
    "unknown",
    { warning: true, message: "Restart the Nyte server?", detail: "Chats pick up where they left off once it starts again. Commands running in terminals stop.", buttons: ["Restart Server", "Cancel"], defaultId: 1 },
    "The server didn't say what it is doing within 3 seconds.",
  ),

  server("settings-pair", { surface: PAIR, doc: "The code is a sample and scans to nothing.", steps: pair, actions: { "pair.copy-link": dialog("Copy Link"), "pair.done": dialog("Done") } }),
  server("settings-pair-opening", { surface: PAIR, server: settingsServer({ call: { "server.pairing.open": undefined } }), steps: pair, actions: { "pair.done": dialog("Done") } }),
  server("settings-pair-address-pending", {
    surface: PAIR,
    doc: "The certificate lapsed while the dialog was open.",
    ...prepared(async (page) => {
      await pair(page);
      await sendNext(page);
    }, { "server.tailscale.watch": thenLater(TAILNET, { ...TAILNET, https: "pending", address: undefined }) }),
    actions: { "pair.copy-link": dialog("Copy Link") },
  }),
  server("settings-pair-expired", {
    surface: PAIR,
    server: settingsServer({ call: { "server.pairing.open": { ...PAIRING, until: "2026-01-01T12:00:02Z" } } }),
    steps: async (page) => {
      await pair(page);
      await page.clock.fastForward(3000);
    },
    actions: { "pair.new-code": dialog("Show New Code") },
  }),
  server("settings-pair-failed", {
    surface: PAIR,
    server: settingsServer({ call: { "server.pairing.open": { error: "The server isn't on the tailnet with its HTTPS address ready." } } }),
    steps: pair,
    actions: { "pair.new-code": dialog("Show New Code") },
  }),
  server("settings-pair-request", {
    surface: PAIR,
    server: watch({ "server.pairing.watch": { devices: DEVICES, window: asking } }),
    steps: pair,
    actions: { "pair.accept": dialog("Pair"), "pair.reject": dialog("Turn Away") },
  }),
  server("settings-pair-answering", {
    surface: PAIR,
    server: watch({ "server.pairing.watch": { devices: DEVICES, window: asking } }),
    steps: async (page) => {
      await pair(page);
      await dialog("Pair")(page).click();
    },
    actions: {},
  }),
  server("settings-pair-paired", {
    surface: PAIR,
    server: settingsServer({ watch: { "server.pairing.watch": { devices: DEVICES, window: asking } }, call: { "server.pairing.confirm": {} } }),
    steps: async (page) => {
      await pair(page);
      await dialog("Pair")(page).click();
    },
    actions: { "pair.another": dialog("Pair Another"), "pair.done": dialog("Done") },
  }),

  server("settings-unpair", {
    surface: at("Unpair confirmation"),
    steps: (page) => button("Unpair…")(page).first().click(),
    actions: { "unpair.confirm": confirm("Unpair"), "unpair.cancel": confirm("Cancel") },
  }),
  server("settings-unpair-pending", {
    surface: at("Unpair confirmation"),
    steps: async (page) => {
      await button("Unpair…")(page).first().click();
      await confirm("Unpair")(page).click();
    },
    actions: {},
  }),
  server("settings-tailscale-sign-out", {
    surface: at("Sign out of Tailscale confirmation"),
    steps: (page) => button("Sign Out…")(page).click(),
    actions: { "tailscale-sign-out.confirm": confirm("Sign Out"), "tailscale-sign-out.cancel": confirm("Cancel") },
  }),
];
