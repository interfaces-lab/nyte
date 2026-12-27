import { ago } from "../sample.mjs";
import { macWith, main, prepared, say, settingsServer } from "../samples/settings.mjs";

const at = (name) => `desktop-settings/${name}`;
const APP = at("App update toast");
const SERVER = at("Server update toast");
const RESTART = at("Server restart toast");
const MOON = at("Server restart moon");
const toast = (page) => page.locator('[data-slot="toast"]').first();
const inToast = (name) => (page) => toast(page).getByRole("button", { name, exact: true });
/** Kept from screen readers until the stack is pointed at. */
const dismiss = (page) => toast(page).locator('[aria-label="Dismiss notification"]');
const READY = macWith({ getUpdates: { version: "0.4.4", channel: "stable", checkedAt: ago(35), state: { kind: "ready", version: "0.4.5" } } });
const RESTARTING = macWith({ getServerUpdate: { kind: "restarting" } });
const away = { ...settingsServer(), state: { kind: "away", since: Date.parse(ago(0)), attempt: 1, unstable: false } };

/** The app offers a server update when a call meets a server too old for it. The sample connection never says so, so this keeps the handler to call. */
const tooOld = {
  before: (page) =>
    page.route("**/assets/index-*.js", async (route) => {
      const response = await import("node:fs/promises").then(({ readFile }) => readFile(new URL(`../app${new URL(route.request().url()).pathname}`, import.meta.url), "utf8"));
      await route.fulfill({ contentType: "text/javascript", body: response.replace("onUnsupported: (", "onUnsupported: window.sceneUnsupported = (") });
    }),
  steps: async (page) => {
    await page.evaluate(() => window.sceneUnsupported("chats.pin"));
    await page.waitForTimeout(400);
  },
};
/** Draws the moon as it moves, which a scene otherwise stills. */
const moving = {
  ...prepared(),
  before: (page) => page.emulateMedia({ reducedMotion: "no-preference" }),
};

export default [
  main("settings-update-toast", {
    surface: APP,
    doc: "Stays until dismissed.",
    bridge: READY,
    actions: { "update-toast.restart": inToast("Restart Nyte"), "update-toast.dismiss": dismiss },
  }),
  main("settings-update-toast-failed", {
    surface: APP,
    bridge: READY,
    before: (page) =>
      page.addInitScript(() => {
        const shell = window.nyteShell;
        window.nyteShell = new Proxy(shell, { get: (target, key) => (key === "restartToUpdate" ? () => Promise.reject(new Error("The update couldn't be verified.")) : target[key]) });
      }),
    steps: async (page) => {
      await inToast("Restart Nyte")(page).click();
      await page.waitForTimeout(400);
    },
    actions: { "update-toast.dismiss": dismiss },
  }),

  main("settings-server-toast", { surface: SERVER, doc: "Stays until dismissed.", ...tooOld, actions: { "server-toast.update": inToast("Update Server…"), "server-toast.dismiss": dismiss } }),
  main("settings-server-toast-web", { surface: SERVER, doc: "A browser can't update the server.", ...tooOld, bridge: { nyteShell: { platform: "web" } }, actions: { "server-toast.dismiss": dismiss } }),
  main("settings-server-toast-failed", {
    surface: SERVER,
    ...tooOld,
    before: async (page) => {
      await tooOld.before(page);
      await page.addInitScript(() => {
        const shell = window.nyteShell;
        window.nyteShell = new Proxy(shell, { get: (target, key) => (key === "restartServer" ? () => Promise.reject(new Error("The server didn't stop.")) : target[key]) });
      });
    },
    steps: async (page) => {
      await tooOld.steps(page);
      await inToast("Update Server…")(page).click();
      await page.waitForTimeout(400);
    },
    actions: { "server-toast.dismiss": dismiss },
  }),

  main("settings-restart-toast", { surface: RESTART, doc: "Dismissing it doesn't stop the restart.", bridge: RESTARTING, actions: { "restart-toast.dismiss": dismiss } }),
  main("settings-restart-toast-back", {
    surface: RESTART,
    doc: "Closes after 2.5 seconds.",
    bridge: RESTARTING,
    ...prepared(async (page) => {
      await say(page, "onServerUpdateChange", { kind: "current" });
      await page.waitForTimeout(400);
    }),
    actions: { "restart-toast.dismiss": dismiss },
  }),

  main("settings-moon", {
    surface: MOON,
    doc: "The shadow covers more of the window as running chats pause. Clicks pass through.",
    bridge: RESTARTING,
    ...moving,
    steps: (page) => page.waitForTimeout(1200),
    actions: { "moon.view": "[data-moon-phase]" },
  }),
  main("settings-moon-dark", {
    surface: MOON,
    doc: "The connection is lost. The shadow leaves the other way once the server is back.",
    bridge: RESTARTING,
    server: away,
    ...moving,
    steps: (page) => page.waitForTimeout(1200),
    actions: { "moon.view": "[data-moon-phase]" },
  }),
  main("settings-moon-dark-mode", { surface: MOON, dark: true, bridge: RESTARTING, ...moving, steps: (page) => page.waitForTimeout(1200), actions: { "moon.view": "[data-moon-phase]" } }),
];
