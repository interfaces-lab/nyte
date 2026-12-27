// The chat dock beside the editor, its switcher and the folder's list of chats.
import { chat, CHATS, NYTE, RETRY, transcript, turn } from "../sample.mjs";
import { button, codeWindow, item, SOCKET } from "../samples/code.mjs";

const DOCKS = "nyte.code.chat-docks.v1";
const dock = (name, surface, { shows = { docked: "chat_retry" }, chats = CHATS, more = false, server = {}, ...rest } = {}) =>
  codeWindow({
    name: `code-chat${name}`,
    surface: `desktop-workbench/${surface}`,
    tab: SOCKET,
    storage: { [DOCKS]: { [NYTE]: { shown: true, width: 448, at: 1, recent: ["chat_retry", "chat_cold"], ...shows } } },
    ...rest,
    server: { ...server, watch: { "chats.watch": { chats, pinned: [], more }, "turns.watch": RETRY, ...server.watch }, call: { "chats.read": RETRY, ...server.call } },
    actions: rest.actions ?? {},
  });
const chatDock = (state, rest) => dock(`-dock${state}`, "Chat dock", rest);
const switcher = (state, { before, ...rest } = {}) =>
  dock(`-switcher${state}`, "Chat switcher menu", {
    steps: async (page) => {
      await before?.(page);
      await button("Switch Chat")(page).click();
    },
    ...rest,
  });
const list = (state, rest) => dock(`-list${state}`, "Folder chats list", { shows: {}, ...rest });
const aside = (page) => page.getByRole("complementary", { name: "Chat" });
const OUTSIDE = transcript(CHATS[1], [turn("outside", 16, "Where do you read the proxy from?", "From `HTTPS_PROXY`, set in [.zshrc](/Users/sam/.zshrc).")]);

export default [
  chatDock("", {
    actions: {
      "dock.switch": button("Switch Chat"),
      "dock.open-nyte": button("Open in Nyte"),
      "dock.close": button("Close Chat"),
      "dock.resize": (page) => page.getByRole("separator", { name: "Resize chat" }),
    },
  }),
  chatDock("-new-chat", { shows: { draft: "draft_1" } }),
  chatDock("-offline", { server: { state: { kind: "away", reason: "the connection dropped", since: 1767268800000, unstable: false } } }),
  chatDock("-file-outside", {
    server: { watch: { "turns.watch": OUTSIDE }, call: { "chats.read": OUTSIDE } },
    steps: async (page) => {
      await aside(page).getByText(".zshrc").click();
      await page.waitForTimeout(400);
    },
  }),

  switcher("", {
    before: async (page) => {
      await button("Switch Chat")(page).click();
      await item("New Chat")(page).click();
      await aside(page).locator("[contenteditable=true], textarea").first().click();
      await page.keyboard.type("Log each reconnect with its delay");
      await page.waitForTimeout(600);
      await button("Switch Chat")(page).click();
      await page.getByRole("menuitemradio", { name: "Fix reconnect backoff" }).click();
      await page.waitForTimeout(300);
    },
    more: true,
    actions: {
      "chat-switcher.new": (page) => page.getByRole("menu").getByRole("menuitem", { name: "New Chat", exact: true }),
      "chat-switcher.draft": (page) => page.getByRole("menu").getByRole("menuitem", { name: /^Log each reconnect/ }),
      "chat-switcher.chat": (page) => page.getByRole("menuitemradio", { name: "Benchmark cold start" }),
      "chat-switcher.all": item("Show All Chats"),
    },
  }),
  switcher("-no-drafts"),
  switcher("-no-chats", { shows: { draft: "draft_1", recent: [] }, chats: [] }),

  list("", {
    more: true,
    actions: {
      "folder-chats.new": (page) => aside(page).getByRole("button", { name: "New Chat", exact: true }),
      "folder-chats.open": (page) => aside(page).getByRole("button", { name: "Benchmark cold start" }),
      "folder-chats.more": (page) => aside(page).getByRole("button", { name: "Show More" }),
    },
  }),
  list("-loading", { server: { watch: { "chats.watch": undefined } } }),
  list("-empty", { chats: [chat("order", "Order form validation", 40, { folder: "/Users/sam/Developer/bakery-site" })] }),
];
