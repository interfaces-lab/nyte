import { base } from "../sample.mjs";

const row = (page, title) => page.locator("nav").getByText(title, { exact: true });
const item = (name) => (page) => page.getByRole("menuitem", { name });

export default [
  { ...base, name: "chat-window", surface: "desktop-shell/Sidebar chat list", actions: {} },
  {
    ...base,
    name: "chat-row-menu",
    surface: "desktop-shell/Chat row menu",
    steps: (page) => row(page, "Benchmark cold start").click({ button: "right" }),
    actions: {
      "chat-menu.open-side": item("Open to the Side"),
      "chat-menu.pin": item("Pin Chat"),
      "chat-menu.rename": item("Rename Chat…"),
      "chat-menu.archive": item("Archive Chat"),
      "chat-menu.delete": item("Delete Chat…"),
    },
  },
  {
    ...base,
    name: "delete-chat-dialog",
    surface: "desktop-shell/Delete Chat dialog",
    steps: async (page) => {
      await row(page, "Benchmark cold start").click({ button: "right" });
      await item("Delete Chat…")(page).click();
    },
    actions: {
      "delete-chat.cancel": (page) => page.getByRole("button", { name: "Cancel" }),
      "delete-chat.confirm": (page) => page.getByRole("alertdialog").getByRole("button", { name: "Delete Chat" }),
    },
  },
];
