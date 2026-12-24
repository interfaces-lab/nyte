import { ago } from "../sample.mjs";
import { boxButton, button, macWith, messageBox, settingsPage, web } from "../samples/settings.mjs";

const general = settingsPage("general");
const SURFACE = "desktop-settings/General settings page";
const select = (name) => (page) => page.getByRole("combobox", { name, exact: true });
const toggle = (name) => (page) => page.getByRole("switch", { name, exact: true });
const updates = (state, rest = {}) => macWith({ getUpdates: { version: "0.4.4", channel: "stable", checkedAt: ago(35), state, ...rest } });

const states = [
  ["checking", { kind: "checking" }],
  ["unreachable", { kind: "unreachable", message: "The Internet connection appears to be offline." }],
  ["downloading", { kind: "downloading", version: "0.4.5", percent: 46 }],
  ["installing", { kind: "installing", version: "0.4.5" }, "The Mac app closes a moment later."],
  ["download-failed", { kind: "failed", version: "0.4.5", message: "The download stopped before it finished." }],
];

export default [
  general("settings-general", {
    surface: SURFACE,
   
    actions: {
      "general.check-updates": button("Check Now"),
      "general.channel": select("Channel"),
      "general.auto-install": toggle("Install updates automatically"),
      "general.open-in": select("Open folders and files in"),
      "general.start-with": select("Start with"),
      "general.default-app": button("Make Nyte Default"),
      "general.confirm-remove-folder": toggle("Confirm before removing folders"),
      "general.developer-mode": toggle("Developer mode"),
      "general.settle-after": select("Settle stopped chats after"),
    },
  }),
  general("settings-general-ready", {
    surface: SURFACE,
   
    bridge: updates({ kind: "ready", version: "0.4.5" }),
    actions: { "general.restart-to-update": button("Restart to Update") },
  }),
  general("settings-general-staged", {
    surface: SURFACE,
   
    doc: "A build made on this Mac is ready to install.",
    bridge: updates({ kind: "idle" }, { staged: { version: "0.4.5", builtAt: ago(8), source: { commit: "8f3c1d20aa", dirty: true }, parts: [] } }),
    actions: { "general.restart-to-update": button("Restart to Update") },
  }),
  ...states.map(([name, state, doc]) => general(`settings-general-${name}`, { surface: SURFACE, ...(doc === undefined ? {} : { doc }), bridge: updates(state), actions: {} })),
  general("settings-general-update-loading", { surface: SURFACE, doc: "Before the Mac app reports its version.", bridge: macWith({ getUpdates: undefined }), actions: {} }),
  general("settings-general-updates-unavailable", {
    surface: SURFACE,
   
    bridge: updates({ kind: "idle" }, { unavailable: "This build doesn't update itself." }),
    actions: {},
  }),
  general("settings-general-default-nyte", { surface: SURFACE, bridge: macWith({ getDefaultApp: { kind: "nyte" } }), actions: {} }),
  general("settings-general-default-unavailable", { surface: SURFACE, doc: "The default app row hides when macOS can't say. Off macOS it never shows.", bridge: macWith({ getDefaultApp: { kind: "unavailable" } }), actions: {} }),
  general("settings-general-web", { surface: SURFACE, doc: "In a browser only these rows show.", bridge: web, actions: {} }),
  general("settings-general-channel-menu", { surface: SURFACE, steps: (page) => select("Channel")(page).click(), actions: { "general.channel": select("Channel") } }),
  general("settings-general-open-in-menu", {
    surface: SURFACE,
   
    doc: "Start with offers the same two apps.",
    steps: (page) => select("Open folders and files in")(page).click(),
    actions: { "general.open-in": select("Open folders and files in") },
  }),
  general("settings-general-settle-menu", { surface: SURFACE, steps: (page) => select("Settle stopped chats after")(page).click(), actions: { "general.settle-after": select("Settle stopped chats after") } }),
  {
    name: "settings-restart-unsaved",
    surface: "desktop-settings/Restart without saving question",
    doc: "A macOS message box, drawn from its text in main/dialogs.ts.",
    width: 420,
    height: 320,
    markup: messageBox({
      warning: true,
      message: "Restart Nyte without saving?",
      detail: "Files you changed in Nyte and haven't saved go back to how they were.",
      buttons: ["Restart Nyte", "Cancel"],
      defaultId: 1,
    }),
    actions: { "restart-unsaved.confirm": boxButton("Restart Nyte"), "restart-unsaved.cancel": boxButton("Cancel") },
  },
];
