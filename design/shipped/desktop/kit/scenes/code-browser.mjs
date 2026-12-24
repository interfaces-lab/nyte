// The Browser tab in the main window's workbench, its panels, and the menu and message boxes macOS draws for it.
import { LINE, messageBox, popup, row } from "../samples/code-native.mjs";
import { benchTab, button, mainWindow } from "../samples/code.mjs";

const PAGE = "https://docs.example.com/reconnect";
const VIEWS = { xray: false, rulers: false, grid: false, contrast: false, comment: false };
const READY = {
  url: PAGE,
  title: "Reconnecting",
  loading: false,
  canGoBack: true,
  canGoForward: false,
  secure: "https",
  blocking: "on",
  blocked: 3,
  agentHolders: 0,
  shared: false,
  emulation: { device: null, scheme: null },
  fullscreen: false,
  deniedPermissions: [],
  design: { on: false, views: VIEWS },
};
const design = (views = {}) => ({ design: { on: true, views: { ...VIEWS, ...views } } });
const PHONE = { emulation: { device: { width: 390, height: 844, mobile: true }, scheme: "dark" } };
const visit = (url, title, days = 1, visits = 3) => ({ url, title, visitedAt: Date.parse("2026-01-01T11:00:00Z") - days * 86_400_000, visits });
const HISTORY = [visit(PAGE, "Reconnecting", 0, 6), visit("https://docs.example.com/backoff", "Exponential backoff"), visit("https://www.rfc-editor.org/rfc/rfc6455", "RFC 6455: The WebSocket Protocol", 2), visit("http://localhost:4321/", "Nyte docs preview", 3, 9)];
const MARKS = [{ url: "https://docs.example.com/backoff", title: "Exponential backoff" }, { url: "https://developer.mozilla.org/docs/Web/API/WebSocket", title: "WebSocket on MDN" }];
const kept = (items, visible = true) => ({ "nyte:browser:bookmarks:v1": { visible, items } });

/** The page the tab shows, in the page's own look. */
const site = `<div style="box-sizing:border-box;width:100%;height:100%;overflow:hidden;background:#ffffff;color:#1c1917;font:15px/24px Georgia,serif;padding:28px 32px">
<div style="font:600 13px/20px system-ui,sans-serif;color:#78716c">Example Docs</div>
<div style="font:700 28px/36px system-ui,sans-serif;margin:20px 0 10px">Reconnecting</div>
<div>A client that loses its socket waits, then tries again. Each failure doubles the wait, up to a limit.</div>
<div style="font:600 18px/26px system-ui,sans-serif;margin:22px 0 8px">Timing</div>
<div style="background:#f5f5f4;border-radius:8px;padding:12px 14px;font:13px/20px ui-monospace,Menlo,monospace;white-space:nowrap">250 ms, 500 ms, 1 s, 2 s, 4 s</div>
<div style="display:inline-block;margin-top:22px;background:#1d4ed8;color:#ffffff;border-radius:8px;padding:8px 14px;font:600 14px/20px system-ui,sans-serif">Try it</div></div>`;

const page = (prefix, name) => (state, { given = {}, url = PAGE, history = HISTORY, find, openFails, surface = "tab_page", then, tab = {}, ...rest } = {}) =>
  mainWindow({
    name: `${prefix}${state}`,
    surface: `desktop-workbench/${name}`,
    tabs: [benchTab("tab_page", "browser", { url, ...tab })],
    needs: { browser: { surface, state: { ...READY, url: url === "about:blank" ? "" : url, ...given }, history, html: site, find, openFails } },
    steps: async (page) => {
      await page.waitForTimeout(300);
      await then?.(page);
      await page.waitForTimeout(200);
    },
    ...rest,
  });
const say = (event) => (page) => page.evaluate((event) => window.kit.say(event), event);
const browser = page("browser-tab", "Browser tab");
const panel = (page) => page.getByRole("region", { name: "Browser" });
const field = (page) => page.getByRole("combobox", { name: "Address" });

const suggestions = (state, { words, ...rest } = {}) =>
  page("browser-address", "Address suggestions")(state, {
    storage: kept(MARKS, false),
    then: async (page) => {
      await field(page).click();
      if (words !== undefined) await page.keyboard.type(words, { delay: 30 });
      await rest.after?.(page);
    },
    ...rest,
  });
const option = (name) => (page) => page.getByRole("option", { name });

const shield = (state, rest) => page("browser-shield", "Ad blocking menu")(state, { then: (one) => one.getByRole("button", { name: /^(?:Ad blocking.*|\d+|paused|off)$/iu }).first().click(), ...rest });
const designBar = page("browser-design", "Design bar");
const toggle = (name) => (page) => page.getByRole("button", { name, exact: true });
const screens = (state, rest) => page("browser-screen", "Screen and appearance menu")(state, { given: design(), then: (page) => button("Screen and Appearance")(page).click(), ...rest });
const radio = (name) => (page) => page.getByRole("menuitemradio", { name, exact: true });

const pick = { source: { kind: "browser", url: PAGE, selector: "a.try" }, text: "Try it", box: { x: 32, y: 262, width: 72, height: 36 } };
const comment = (state, words, rest) =>
  page("browser-comment", "Page comment popover")(state, {
    given: design({ comment: true }),
    then: async (page) => {
      await say({ kind: "browser_design_pick", pick })(page);
      await page.waitForTimeout(300);
      if (words !== "") await page.keyboard.type(words);
    },
    ...rest,
  });

const find = (state, words, result, rest) =>
  page("browser-find", "Browser find bar")(state, {
    find: result,
    then: async (page) => {
      await panel(page).getByRole("button", { name: "Browser actions" }).focus();
      await page.keyboard.press("Meta+KeyF");
      await page.waitForTimeout(150);
      if (words !== "") await page.keyboard.type(words);
    },
    ...rest,
  });
const file = (id, state, received, rest = {}) => ({ id, url: `${PAGE}/${id}`, filename: `${id}.zip`, path: `/Users/sam/Downloads/${id}.zip`, received, total: 4_718_592, state, ...rest });
const downloads = (state, files, rest) =>
  page("browser-downloads", "Downloads bar")(state, {
    then: async (page) => {
      for (const download of files) await say({ kind: "browser_download", download })(page);
    },
    ...rest,
  });
const visits = (state, rest) =>
  page("browser-history", "Visit history panel")(state, {
    then: async (page) => {
      await panel(page).getByRole("button", { name: "Browser actions" }).focus();
      await page.keyboard.press("Meta+KeyY");
      await page.waitForTimeout(200);
      await rest.after?.(page);
    },
    ...rest,
  });
const bar = page("browser-bookmarks", "Bookmark bar");
const login = (state, realm, rest) => page("browser-login", "Browser sign-in dialog")(state, { then: say({ kind: "browser_login_requested", host: "docs.example.com", realm }), ...rest });
const dialog = (page) => page.getByRole("dialog");

const menuRows = ({ page: on = true, logs = on, shown = false } = {}) => [
  row("browser-menu.chat-screenshot", "Add Screenshot to Chat", "", { off: !on }),
  row("browser-menu.chat-console", "Add Console Logs to Chat", "", { off: !logs }),
  LINE,
  row("browser-menu.screenshot", "Save Screenshot…", "", { off: !on }),
  LINE,
  row("browser-menu.hard-reload", "Hard Reload", "", { off: !on }),
  row("browser-menu.copy-url", "Copy Current URL", "", { off: !on }),
  LINE,
  row("browser-menu.bookmarks", "Show Bookmark Bar", "", { checked: shown }),
  LINE,
  row("browser-menu.close-tabs", "Close All Browser Tabs"),
  LINE,
  row("browser-menu.clear-history", "Clear Browsing History"),
  row("browser-menu.clear-cookies", "Clear Cookies"),
  row("browser-menu.clear-cache", "Clear Cache"),
];
const native = (name, surface, doc, drawn) => ({ name, surface: `desktop-workbench/${surface}`, doc, ...drawn });
const clear = (name, message, detail) =>
  native(`browser-clear-${name}`, "Clear browsing data dialog", "Drawn by macOS.", messageBox({ message, detail, buttons: [["clear-browsing.cancel", "Cancel"], ["clear-browsing.confirm", "Clear"]] }));

export default [
  browser("", {
    actions: {
      "browser.back": button("Go back"),
      "browser.forward": button("Go forward"),
      "browser.reload": button("Reload page"),
      "browser.address": field,
      "browser.share": button("Share with Agents"),
      "browser.design": button("Design Mode"),
      "browser.shield": (page) => panel(page).getByRole("button", { name: /3/u }),
      "browser.external": (page) => panel(page).getByLabel("Open in system browser"),
      "browser.actions": button("Browser actions"),
      ...Object.fromEntries("back reload hard-reload address find find-step bookmark history zoom devtools design".split(" ").map((name) => [`browser.${name}-key`, null])),
    },
  }),
  browser("-blank", { url: "about:blank", given: { title: "", canGoBack: false, secure: "none" }, history: [] }),
  browser("-loading", { given: { loading: true }, actions: { "browser.reload": button("Stop loading page") } }),
  browser("-permissions-blocked", { given: { deniedPermissions: ["notifications", "geolocation"] } }),
  browser("-load-error", { given: { error: { code: -105, description: "ERR_NAME_NOT_RESOLVED" } }, actions: { "browser.retry": button("Try Again") } }),
  browser("-untrusted-certificate", { url: "https://localhost:8443/", given: { title: "localhost:8443", secure: "none", error: { code: -202, description: "ERR_CERT_AUTHORITY_INVALID", untrustedHost: "localhost:8443" } }, actions: { "browser.trust": button("Continue to localhost:8443") } }),
  browser("-failure", {
    then: async (page) => {
      await page.evaluate(() => {
        window.nyteBrowser.share = () => Promise.reject(new Error("This browser tab is closed"));
      });
      await button("Share with Agents")(page).click();
    },
    actions: { "browser.dismiss-failure": button("Dismiss browser error") },
  }),
  browser("-shared", { given: { shared: true } }),
  browser("-agent-held", { given: { agentHolders: 1 }, doc: "Sharing is not offered while an agent holds the page." }),
  browser("-agent-active", { given: { agentHolders: 1 }, surface: "agent:chat_layout:1", tab: { surface: "agent:chat_layout:1" } }),
  browser("-fullscreen", { given: { fullscreen: true }, doc: "A page that asks for full screen covers the window." }),

  suggestions("", {
    words: "backoff",
    storage: kept([{ url: "https://en.wikipedia.org/wiki/Exponential_backoff", title: "Exponential backoff on Wikipedia" }, ...MARKS], false),
    actions: {
      "address.go": option(/^Go to/u),
      "address.search": option(/^Search for/u),
      "address.history": option(/docs\.example\.com\/backoff/u),
      "address.bookmark": option(/on Wikipedia/u),
      "address.move-key": null,
      "address.complete-key": null,
      "address.forget-key": null,
      "address.escape-key": null,
    },
  }),
  suggestions("-recent"),
  suggestions("-completed", { words: "docs", doc: "The rest of the address is selected, so typing replaces it. Tab keeps it." }),
  suggestions("-previewing", {
    after: async (page) => {
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("ArrowDown");
    },
  }),

  native("browser-menu", "Browser actions menu", "Drawn by macOS.", popup(menuRows())),
  native("browser-menu-blank-page", "Browser actions menu", "With no page open.", popup(menuRows({ page: false }))),
  native("browser-menu-no-console", "Browser actions menu", "The page has logged nothing.", popup(menuRows({ logs: false }))),
  native("browser-menu-bookmarks-shown", "Browser actions menu", "With the bookmark bar on.", popup(menuRows({ shown: true }))),
  page("browser-menu", "Browser actions menu")("-no-chat", {
    doc: "What a chat row does when no chat is open.",
    then: async (page) => {
      await page.evaluate(() => {
        window.kit.menu = "chat-screenshot";
        window.nyteBrowser.excerpt = () => Promise.reject(new Error("Open a chat, then try again."));
      });
      await button("Browser actions")(page).click();
    },
  }),

  clear("history", "Clear browsing history for this folder?"),
  clear("history-home", "Clear browsing history for Home?"),
  clear("cookies", "Clear cookies?", "Every Browser tab shares them, so this may sign you out of websites everywhere."),
  clear("cache", "Clear the browser cache?"),

  shield("", { actions: { "shield.site": (page) => page.getByRole("menuitemcheckbox", { name: "Block on docs.example.com" }), "shield.everywhere": (page) => page.getByRole("menuitemcheckbox", { name: "Block Ads and Trackers" }) } }),
  shield("-paused", { given: { blocking: "paused", blocked: 0 } }),
  shield("-off", { given: { blocking: "off", blocked: 0 } }),
  shield("-unavailable", { given: { blocking: "unavailable", blocked: 0 } }),

  designBar("", {
    given: design({ xray: true }),
    doc: "The page draws the outlines, rulers and grid itself.",
    actions: {
      "design.exit": button("Exit Design Mode"),
      "design.xray": toggle("X-ray"),
      "design.rulers": toggle("Rulers"),
      "design.grid": toggle("Grid"),
      "design.contrast": toggle("Contrast"),
      "design.comment": toggle("Comment"),
      "design.device": button("Screen and Appearance"),
      "design.pick": null,
      "design.parent-key": null,
      "design.exit-key": null,
    },
  }),
  designBar("-comment-on", { given: design({ comment: true }) }),
  designBar("-emulation-only", { given: PHONE, actions: { "design.exit": button("Reset Screen and Appearance") } }),

  screens("", {
    given: { ...design(), emulation: { device: { width: 390, height: 844, mobile: true }, scheme: null } },
    actions: {
      "screen-menu.fit": radio("Fit Panel"),
      "screen-menu.phone": radio("Phone 390 × 844"),
      "screen-menu.small-phone": radio("Small Phone 360 × 640"),
      "screen-menu.tablet": radio("Tablet 820 × 1180"),
      "screen-menu.laptop": radio("Laptop 1280 × 800"),
      "screen-menu.desktop": radio("Desktop 1920 × 1080"),
      "screen-menu.rotate": (page) => page.getByRole("menuitem", { name: "Rotate" }),
      "screen-menu.system": radio("System"),
      "screen-menu.light": radio("Light"),
      "screen-menu.dark": radio("Dark"),
    },
  }),
  screens("-fit", { doc: "Rotate needs a device." }),

  comment("", "Make this match the primary button", {
    actions: { "page-comment.text": (page) => page.getByRole("textbox", { name: "Comment" }), "page-comment.cancel": button("Cancel"), "page-comment.send": button("Add to Chat") },
  }),
  comment("-empty", ""),

  find("", "wait", { active: 2, total: 5 }, {
    actions: {
      "browser-find.query": (page) => page.getByRole("textbox", { name: "Find in page" }),
      "browser-find.previous": button("Previous match"),
      "browser-find.next": button("Next match"),
      "browser-find.close": button("Close find"),
    },
  }),
  find("-empty-query", "", undefined),
  find("-no-match", "jitter", { active: 0, total: 0 }),

  downloads("", [file("reconnect-traces", "completed", 4_718_592), file("reconnect-logs", "progressing", 1_887_436)], {
    actions: {
      "downloads.cancel": (page) => page.getByRole("status", { name: "Downloads" }).getByRole("button", { name: "Cancel" }),
      "downloads.reveal": button("Reveal in Finder"),
      "downloads.dismiss": button("Dismiss reconnect-traces.zip"),
    },
  }),
  downloads("-stopped", [file("reconnect-traces", "interrupted", 90_000), file("reconnect-logs", "cancelled", 1_887_436)]),

  visits("", {
    doc: "No button or menu opens this, only a shortcut.",
    actions: {
      "visits.open": (page) => page.getByRole("navigation", { name: "Visit history" }).getByRole("link", { name: /^Exponential backoff/u }),
      "visits.remove": button("Remove from history: Exponential backoff"),
      "visits.resize": (page) => page.getByRole("separator", { name: "Resize side panel" }),
    },
  }),
  visits("-empty", { history: [] }),

  bar("", {
    storage: kept(MARKS),
    actions: { "bookmarks.toggle": button("Bookmark Page"), "bookmarks.open": (page) => page.getByRole("link", { name: "WebSocket on MDN" }), "bookmarks.remove": button("Remove bookmark: WebSocket on MDN") },
  }),
  bar("-bookmarked", { storage: kept([{ url: PAGE, title: "Reconnecting" }, ...MARKS]), actions: { "bookmarks.toggle": button("Remove Bookmark") } }),
  bar("-off-web", { url: "about:blank", given: { title: "", canGoBack: false, secure: "none" }, history: [], storage: kept(MARKS) }),

  login("", "Staging", {
    actions: {
      "browser-login.username": (page) => page.getByRole("textbox", { name: "Username" }),
      "browser-login.password": (page) => page.getByLabel("Password", { exact: true }),
      "browser-login.show-password": button("Show password"),
      "browser-login.cancel": (page) => dialog(page).getByRole("button", { name: "Cancel" }),
      "browser-login.submit": (page) => dialog(page).getByRole("button", { name: "Sign In" }),
    },
  }),
  login("-plain", ""),
];
