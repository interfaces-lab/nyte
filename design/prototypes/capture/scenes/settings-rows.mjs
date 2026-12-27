import { button, EXTENSIONS, NOTIFICATIONS, row, settingsPage, settingsServer } from "../samples/settings.mjs";

const at = (name) => `desktop-settings/${name}`;
const toggle = (name) => (page) => page.getByRole("switch", { name, exact: true });
const only = (settings) => settingsServer({ watch: { "settings.watch": { settings, sections: [] } } });
const editor = settingsPage("editor");
const notifications = settingsPage("notifications");
const extensions = settingsPage("extensions");
const ROWS = at("Declared setting rows");
const field = (name) => (page) => page.getByRole("textbox", { name, exact: true });
const inRow = (title, name) => (page) => row(page, title).getByRole("button", { name, exact: true });
const EMPTY = { id: "linear.label", title: "Label for new issues", description: "Linear has no labels yet.", type: "choice", section: "Linear", source: "linear", choices: [] };

export default [
  notifications("settings-notifications", {
    surface: at("Notifications settings page"),
    doc: "Badge the Dock icon also turns its bounce on or off.",
    actions: {
      "notifications.waiting": toggle("Needs you"),
      "notifications.failed": toggle("Fails"),
      "notifications.done": toggle("Finishes"),
      "notifications.subagents": toggle("Include subagent chats"),
      "notifications.dock": toggle("Badge the Dock icon"),
    },
  }),
  notifications("settings-notifications-partial", { surface: at("Notifications settings page"), doc: "Rows the server doesn't declare are hidden.", server: only(NOTIFICATIONS.slice(0, 1)), actions: {} }),
  notifications("settings-notifications-blank", { surface: at("Notifications settings page"), doc: "While settings load, or when they can't be read. No message shows.", server: only([]), actions: {} }),

  editor("settings-editor", {
    surface: at("Editor settings page"),
    actions: {
      "editor.line-numbers": toggle("Line numbers"),
      "editor.word-wrap": toggle("Word wrap"),
      "editor.outline": toggle("Outline"),
      "editor.git-blame": toggle("Git blame"),
      "editor.confirm-delete": toggle("Confirm before deleting files"),
    },
  }),

  extensions("settings-extensions", {
    surface: at("Extensions settings page"),
    doc: "The page is listed only when a setting has no other page.",
    server: only(EXTENSIONS),
    actions: { "extensions.setting": (page) => row(page, "Default team") },
  }),

  extensions("settings-declared", {
    surface: ROWS,
    doc: "One row of each kind.",
    server: only(EXTENSIONS),
    actions: {
      "declared.switch": toggle("Link chats to issues"),
      "declared.choice": (page) => page.getByRole("combobox", { name: "Default team" }),
      "declared.multiple": button("Finishes"),
      "declared.text": field("Release branch"),
      "declared.number": field("Commits to read"),
      "declared.secret": field("Linear API key"),
      "declared.secret-reveal": button("Show Linear API key"),
      "declared.save": inRow("Release branch", "Save"),
      "declared.secret-remove": button("Remove"),
    },
  }),
  extensions("settings-declared-changed", {
    surface: ROWS,
    doc: "Changed text can be saved. 900 is over the limit of 500, and only the disabled Save says so.",
    server: only(EXTENSIONS),
    steps: async (page) => {
      await field("Linear API key")(page).fill("lin_api_sample");
      await button("Show Linear API key")(page).click();
      await field("Release branch")(page).fill("release");
      await field("Commits to read")(page).fill("900");
    },
    actions: { "declared.save": inRow("Release branch", "Save") },
  }),
  extensions("settings-declared-pending", {
    surface: ROWS,
    doc: "Every declared field on the page is off while one saves.",
    server: only(EXTENSIONS),
    steps: (page) => toggle("Link chats to issues")(page).click(),
    actions: {},
  }),
  extensions("settings-declared-choice-menu", {
    surface: ROWS,
    server: only(EXTENSIONS),
    steps: (page) => page.getByRole("combobox", { name: "Default team" }).click(),
    actions: { "declared.choice": (page) => page.getByRole("combobox", { name: "Default team" }) },
  }),
  extensions("settings-declared-no-choices", { surface: ROWS, server: only([EMPTY, ...EXTENSIONS]), actions: {} }),
];
