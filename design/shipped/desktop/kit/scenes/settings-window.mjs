import { EXTENSIONS, macWith, prepared, say, SETTINGS, settingsPage, settingsServer } from "../samples/settings.mjs";

const SURFACE = "desktop-settings/Settings window";
const all = settingsServer({ watch: { "settings.watch": { settings: [...SETTINGS, ...EXTENSIONS], sections: [] } } });
const page = (id) => settingsPage(id);
const nav = (name) => (page) => page.getByRole("navigation", { name: "Settings" }).getByRole("button", { name, exact: true });
const server = (page) => page.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: /^Nyte Server/u });
const search = (page) => page.getByRole("searchbox", { name: "Search Settings" });
const status = (name, doc, rest) => page("general")(`settings-window-server-${name}`, { surface: SURFACE, doc, ...rest, actions: { "settings.nav-server": server } });
const connecting = { ...settingsServer(), state: { kind: "connecting" } };

export default [
  page("editor")("settings-window", {
    surface: SURFACE,
    server: all,
    doc: "macOS draws the close button. Command+W hides the window and drops unsaved text.",
    steps: async (page) => {
      await nav("Appearance")(page).click();
      await nav("Editor")(page).click();
      await page.getByRole("button", { name: "Back", exact: true }).click();
      await page.mouse.move(600, 600);
    },
    actions: {
      "settings.search": search,
      "settings.nav-server": server,
      "settings.nav-general": nav("General"),
      "settings.nav-appearance": nav("Appearance"),
      "settings.nav-editor": nav("Editor"),
      "settings.nav-models": nav("Models"),
      "settings.nav-notifications": nav("Notifications"),
      "settings.nav-usage": nav("Usage"),
      "settings.nav-extensions": nav("Extensions"),
      "settings.back": (page) => page.getByRole("button", { name: "Back", exact: true }),
      "settings.forward": (page) => page.getByRole("button", { name: "Forward", exact: true }),
      "settings.drag-window": (page) => page.getByRole("main").getByRole("banner").or(page.locator("main > header")),
      "settings.back-key": null,
      "settings.forward-key": null,
      "settings.close": null,
    },
  }),
  page("general")("settings-window-search", {
    surface: SURFACE,
    server: all,
    doc: "Arrow keys move the highlight, Return opens the page, Escape clears the search.",
    steps: (page) => search(page).fill("code"),
    actions: { "settings.search": search, "settings.search-move": null, "settings.search-open": null, "settings.search-clear": null },
  }),
  page("general")("settings-window-no-results", { surface: SURFACE, server: all, steps: (page) => search(page).fill("printer"), actions: { "settings.search": search } }),
  page("extensions")("settings-window-loading", {
    surface: SURFACE,
    doc: "An Extensions page asked for before settings arrive. Its title and body stay blank.",
    server: settingsServer({ watch: { "settings.watch": undefined } }),
    actions: {},
  }),
  page("general")("settings-window-inactive", {
    surface: SURFACE,
    doc: "Another window is in front, so the sidebar dims.",
    ...prepared((page) => say(page, "onActiveChange", false)),
    actions: {},
  }),
  status("update", "Update available", { bridge: macWith({ getServerUpdate: { kind: "available" } }) }),
  status("starting", "The page is reaching the server.", { server: connecting }),
  status("restarting", "The server is restarting.", { bridge: macWith({ getServerUpdate: { kind: "restarting" } }) }),
  status("stopped", "The server is stopped.", { server: connecting, bridge: macWith({ findServer: {} }) }),
];
