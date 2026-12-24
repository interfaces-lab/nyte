// What macOS draws for Nyte: menu bars, the menu bar extra, message boxes, notifications, the Dock and the open panel.
// Labels are from apps/desktop/src/main. Labels of roles are Electron's.
import { readFileSync } from "node:fs";
import { SPLASH_MARKUP } from "../../../../../apps/desktop/src/shared/splash.ts";

const picture = (name) => `data:image/png;base64,${readFileSync(new URL(`../../../../../apps/desktop/resources/${name}`, import.meta.url)).toString("base64")}`;
const DAY = picture("icon-day.png");
const NIGHT = picture("icon.png");
const appIcon = (size, src = DAY) => `<img src="${src}" style="display:block;width:${size}px;height:${size}px;flex:none">`;
/** Nyte's mark, which macOS tints for the menu bar. */
const mark = (size) =>
  `<div style="position:relative;width:${size}px;height:${size}px;flex:none">${[...SPLASH_MARKUP.matchAll(/<svg.*?<\/svg>/gu)].map(([svg]) => svg.replace("<svg ", `<svg width="${size}" height="${size}" style="position:absolute;left:0;top:0" `)).join("")}</div>`;

const INK = "var(--nyte-content-primary)";
const faint = (share) => `color-mix(in srgb, ${INK} ${share}%, transparent)`;
const FONT = "font-family:-apple-system,system-ui,sans-serif;font-size:13px;line-height:16px";
const GLASS = `background:var(--nyte-bg-elevated);border:1px solid ${faint(14)};box-shadow:0 12px 36px rgba(0,0,0,0.24)`;
const screen = (body, more = "") =>
  `<div style="position:relative;width:100%;height:100vh;overflow:hidden;box-sizing:border-box;background:var(--nyte-bg-chrome);color:${INK};${FONT};${more}">${body}</div>`;

const stroke = (paths) =>
  `<svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round" style="flex:none">${paths}</svg>`;
// SF Symbols, by the names the app asks for.
const SYMBOLS = {
  "arrow.down.circle": stroke('<circle cx="7" cy="7" r="5.8"/><path d="M7 4v6M4.6 7.8 7 10.2l2.4-2.4"/>'),
  terminal: stroke('<rect x="1" y="2" width="12" height="10" rx="2.2"/><path d="m3.6 5 2 1.8-2 1.8M7 9h2.6"/>'),
  "xmark.square": stroke('<rect x="1.5" y="1.5" width="11" height="11" rx="2.4"/><path d="m5 5 4 4M9 5 5 9"/>'),
  "doc.on.doc": stroke(
    '<rect x="1.5" y="3.8" width="6.8" height="8.7" rx="1.6"/><path d="M5.4 3.6V3a1.6 1.6 0 0 1 1.6-1.6h3.9A1.6 1.6 0 0 1 12.500 3v5.600a1.600 1.600 0 0 1-1.600 1.600h-2.400"/>',
  ),
};
const CARET = stroke('<path d="m5.200 3.500 3.600 3.500-3.600 3.500"/>');

const LINE = "line";
/** A menu's row: its ID in the inventory, label, keys, and what else it shows. */
const row = (id, label, keys = "", { icon, off = false, sub = false, below, picture: image, tall = false } = {}) => ({
  id,
  label,
  keys,
  icon,
  off,
  sub,
  below,
  image,
  tall,
});
const group = (id, ...rows) => ({ id, rows });

const drawRow = ({ id, label, keys, icon, off, sub, below, image, tall }, gutter) =>
  `<div${id === null ? "" : ` data-id="${id}"`} style="display:flex;align-items:center;gap:7px;min-height:${tall ? 44 : below === undefined ? 24 : 36}px;padding:0 10px;box-sizing:border-box;border-radius:8px;color:${off ? faint(32) : INK}">${
    image ?? (gutter ? `<div style="width:14px;height:14px;flex:none">${icon === undefined ? "" : SYMBOLS[icon]}</div>` : "")
  }<div style="flex:1;min-width:0"><div style="white-space:nowrap">${label}</div>${below === undefined ? "" : `<div style="white-space:nowrap;font-size:11px;line-height:14px;color:${faint(55)}">${below}</div>`}</div>${
    sub ? CARET : keys === "" ? "" : `<div style="white-space:nowrap;padding-left:28px;color:${faint(45)}">${keys}</div>`
  }</div>`;
const drawLine = `<div style="height:1px;margin:5px 10px;background:${faint(12)}"></div>`;
const drawMenu = (entries, { width = 270, left = 0, top = 34, id } = {}) => {
  const all = entries.flatMap((entry) => entry.rows ?? [entry]);
  const gutter = all.some((entry) => entry.icon !== undefined);
  const draw = (entry) =>
    entry === LINE ? drawLine : entry.rows === undefined ? drawRow(entry, gutter) : `<div data-id="${entry.id}">${entry.rows.map(draw).join("")}</div>`;
  return `<div${id === undefined ? "" : ` data-id="${id}"`} style="position:absolute;left:${left}px;top:${top}px;width:${width}px;padding:5px;box-sizing:border-box;border-radius:13px;${GLASS}">${entries.map(draw).join("")}</div>`;
};
const heightOf = (entries) =>
  entries.reduce(
    (sum, entry) => sum + (entry === LINE ? 11 : entry.rows === undefined ? (entry.tall ? 44 : entry.below === undefined ? 24 : 36) : heightOf(entry.rows)),
    0,
  );
const at = (id) => `[data-id="${id}"]`;
const idsOf = (entries) => entries.flatMap((entry) => (entry === LINE || entry.id === null ? [] : [entry.id]));
const claims = (ids) => Object.fromEntries(ids.map((id) => [id, at(id)]));

const APPLE =
  '<svg width="13" height="15" viewBox="0 0 13 15" fill="currentColor" style="flex:none"><path d="M9 .2c.1 1-.3 1.900-.8 2.500-.6.7-1.500 1.200-2.300 1.100-.1-.9.3-1.800.8-2.400C7.300.7 8.300.2 9 .2ZM11.900 5.200c-.2.100-1.700 1-1.700 2.900 0 2.200 2 3 2 3s-.300 1-1 2c-.6.900-1.300 1.700-2.200 1.700-1 0-1.200-.6-2.400-.6-1.100 0-1.500.6-2.400.6s-1.500-.8-2.300-1.900C1 11.600.3 9.700.3 7.900c0-2.900 1.900-4.400 3.700-4.400 1 0 1.800.6 2.400.6s1.500-.7 2.700-.7c.400 0 2 .1 2.800 1.800Z"/></svg>';
const HEADS = { Nyte: 53, File: 42, Edit: 44, View: 49, Go: 39, Window: 68, Help: 49 };
/** A menu bar with one of its menus open. */
const menuBar = (menus, opened, entries, options = {}) => {
  let left = 42;
  const offsets = {};
  const heads = menus.map((name) => {
    const width = HEADS[name];
    offsets[name] = left;
    const head = `<div style="position:absolute;left:${left}px;top:3px;width:${width}px;height:24px;line-height:24px;text-align:center;border-radius:12px;font-weight:${name === "Nyte" ? 700 : 500};background:${name === opened ? faint(12) : "transparent"}">${name}</div>`;
    left += width;
    return head;
  });
  return screen(
    `<div style="position:absolute;left:0;top:0;width:100%;height:30px"><div style="position:absolute;left:16px;top:7px">${APPLE}</div>${heads.join("")}</div>${drawMenu(entries, { left: offsets[opened], ...options })}`,
  );
};

const NYTE_MENUS = ["Nyte", "File", "Edit", "View", "Window", "Help"];
const CODE_MENUS = ["Nyte", "File", "Edit", "View", "Go", "Window"];
const SETTINGS_MENUS = ["Nyte", "File", "Edit", "View", "Window"];

const system = (prefix) => [
  row(`${prefix}services`, "Services", "", { sub: true }),
  LINE,
  row(`${prefix}hide`, "Hide Nyte", "⌘H"),
  row(`${prefix}hide-others`, "Hide Others", "⌥⌘H"),
  row(`${prefix}show-all`, "Show All"),
  LINE,
];
const SYSTEM = [
  row(null, "Services", "", { sub: true }),
  LINE,
  row(null, "Hide Nyte", "⌘H"),
  row(null, "Hide Others", "⌥⌘H"),
  row(null, "Show All"),
  LINE,
  row(null, "Quit Nyte", "⌘Q"),
];
const appMenu = (update, off = false) => [
  row("menubar.app.about", "About Nyte"),
  row("menubar.app.updates", update, "", { icon: "arrow.down.circle", off }),
  row("menubar.app.install-cli", "Install Command-Line Tool…", "", { icon: "terminal" }),
  LINE,
  row("menubar.app.settings", "Settings…", "⌘,"),
  LINE,
  ...system("menubar.app."),
  row("menubar.app.quit", "Quit Nyte", "⌘Q", { icon: "xmark.square" }),
];
const editMenu = (id = () => null) => [
  row(id("undo"), "Undo", "⌘Z"),
  row(id("redo"), "Redo", "⇧⌘Z"),
  LINE,
  row(id("cut"), "Cut", "⌘X"),
  row(id("copy"), "Copy", "⌘C"),
  row(id("paste"), "Paste", "⌘V"),
  row(id("paste-style"), "Paste and Match Style", "⌥⇧⌘V"),
  row(id("delete"), "Delete"),
  row(id("select-all"), "Select All", "⌘A"),
  LINE,
  row(null, "Substitutions", "", { sub: true }),
  row(null, "Speech", "", { sub: true }),
];

const barred =
  (surface, menus) =>
  (name, opened, entries, { doc, options, ids = idsOf(entries), height = heightOf(entries) + 64 } = {}) => ({
    name,
    surface: `desktop-shell/${surface}`,
    ...(doc === undefined ? {} : { doc }),
    width: 640,
    height,
    markup: menuBar(menus, opened, entries, options),
    actions: claims(ids),
  });
const nyte = barred("Nyte window menu bar", NYTE_MENUS);
const code = barred("Nyte Code window menu bar", CODE_MENUS);
const settings = barred("Settings window menu bar", SETTINGS_MENUS);

/** A window's own menus on Windows, with one open. */
const inWindow = (surface, name, menus, columns, { doc = "On Windows, with the window's own menu bar." } = {}) => {
  const height = Math.max(...columns.map(([, entries]) => heightOf(entries))) + 84;
  let left = 8;
  const offsets = {};
  const heads = menus.map((menu) => {
    offsets[menu] = left;
    const width = menu.length * 7 + 18;
    const head = `<div style="position:absolute;left:${left}px;top:34px;width:${width}px;height:24px;line-height:24px;text-align:center;border-radius:4px;background:${columns.some(([opened]) => opened === menu) ? faint(8) : "transparent"}">${menu}</div>`;
    left += width;
    return head;
  });
  const title = `<div style="position:absolute;left:12px;top:9px;display:flex;align-items:center;gap:8px;font-size:12px">${appIcon(16)}Nyte</div>`;
  return {
    name,
    surface: `desktop-shell/${surface}`,
    doc,
    width: 640,
    height,
    markup: screen(
      `${title}${heads.join("")}${columns.map(([opened, entries]) => drawMenu(entries, { left: offsets[opened], top: 60, width: 260 })).join("")}`,
      "font-family:'Segoe UI',system-ui,sans-serif",
    ),
    actions: claims(columns.flatMap(([, entries]) => idsOf(entries))),
  };
};

/** The app's icon under a caution sign, as macOS shows a warning or an error. */
const caution = `<div style="position:relative;width:56px;height:56px"><svg width="56" height="52" viewBox="0 0 56 52" style="position:absolute;left:0;top:2px"><path d="M25 4.500a3.500 3.500 0 0 1 6 0l22 39a3.500 3.500 0 0 1-3 5H6a3.500 3.500 0 0 1-3-5Z" fill="#ffcc00"/><path d="M28 17v15" stroke="#1d1d1f" stroke-width="4.500" stroke-linecap="round"/><circle cx="28" cy="39.500" r="2.700" fill="#1d1d1f"/></svg><div style="position:absolute;left:32px;top:32px">${appIcon(26)}</div></div>`;
/** A message box. Buttons are in the order the app gives them, and macOS puts the first at the right. */
const box = ({ message, detail, buttons, main = 0, trouble = false }) =>
  screen(
    `<div style="width:276px;padding:18px 16px 16px;box-sizing:border-box;border-radius:24px;${GLASS};display:flex;flex-direction:column">${trouble ? caution : `<div style="margin:-4px 0 0 -4px">${appIcon(64)}</div>`}
<div style="margin-top:12px;font-weight:700">${message}</div>${detail === undefined ? "" : `<div style="margin-top:6px;font-size:11px;line-height:14px;overflow-wrap:anywhere">${detail}</div>`}
<div style="display:flex;gap:8px;margin-top:16px">${buttons
      .map(
        ([id, label], index) =>
          `<div data-id="${id}" style="flex:1;height:28px;line-height:28px;text-align:center;border-radius:14px;font-weight:500;${index === main ? "background:#0a7aff;color:#ffffff" : `background:${faint(10)}`}">${label}</div>`,
      )
      .toReversed()
      .join("")}</div></div>`,
    "display:flex;align-items:center;justify-content:center",
  );
const boxed =
  (surface) =>
  (name, content, { doc, height = 320 } = {}) => ({
    name,
    surface: `desktop-shell/${surface}`,
    ...(doc === undefined ? {} : { doc }),
    width: 420,
    height,
    markup: box(content),
    actions: claims(content.buttons.map(([id]) => id)),
  });
const update = boxed("Update dialogs");
const quit = boxed("Quit and restart dialogs");
const cli = boxed("Command-line tool dialogs");
const failure = boxed("Error boxes");
const UPDATE_OK = [["update-dialog.ok", "OK"]];
const UNSAVED = "Files you changed in Nyte and haven't saved go back to how they were.";

const DOTS = { Running: "#34c759", Restarting: "#ff9f0a", "Running with Issues": "#ff9f0a", Stopped: "#ff3b30" };
const extra = (name, status, { issues = [], start = false, chats = [], more, versions = "App and server", updates = "Check for Updates…", doc } = {}) => {
  const badge = `<div style="position:relative;width:32px;height:32px;flex:none">${appIcon(32)}<div style="position:absolute;left:22px;top:22px;width:9px;height:9px;box-sizing:border-box;border-radius:5px;background:${DOTS[status]};border:1px solid var(--nyte-bg-elevated)"></div></div>`;
  const entries = [
    row("tray.header", "Nyte Server", "", { below: status, picture: badge, tall: true }),
    ...issues.map((label) => row(null, label, "", { off: true })),
    ...(start ? [row("tray.start", "Start Nyte Server")] : []),
    ...(chats.length === 0 ? [] : [LINE]),
    ...chats.map(([title, below], index) => row(index === 0 ? "tray.chat" : null, title, "", { below })),
    ...(more === undefined ? [] : [row("tray.more", `${String(more)} More…`)]),
    LINE,
    row("tray.versions", "Nyte 0.4.4", "", { below: versions, icon: "doc.on.doc" }),
    LINE,
    row("tray.updates", updates),
    row("tray.settings", "Settings…", "⌘,"),
    LINE,
    row("tray.quit", "Quit Nyte", "⌘Q"),
  ];
  const clock = `<div style="position:absolute;right:16px;top:7px;font-weight:500">Thu Jan 1  12:00 PM</div>`;
  return {
    name,
    surface: "desktop-shell/Menu bar extra",
    ...(doc === undefined ? {} : { doc }),
    width: 480,
    height: heightOf(entries) + 64,
    markup: screen(
      `<div data-id="tray.open" style="position:absolute;left:136px;top:3px;width:34px;height:24px;border-radius:12px;background:${faint(12)}"><div style="position:absolute;left:9px;top:4px">${mark(16)}</div></div>${clock}${drawMenu(entries, { left: 136, width: 268 })}`,
    ),
    actions: claims(["tray.open", ...idsOf(entries)]),
  };
};
const WORK = [
  ["Review the release flow", "Waiting for you"],
  ["Move the sidebar to any edge", "Working for 4 min"],
];

const note = (body, top = 16) =>
  `<div style="position:absolute;right:16px;top:${top}px;width:344px;height:64px;box-sizing:border-box;padding:0 14px 0 10px;border-radius:20px;${GLASS};display:flex;align-items:center;gap:8px"${top === 16 ? ' data-id="notification.open"' : ""}>${appIcon(42)}<div style="flex:1;min-width:0"><div style="display:flex"><div style="flex:1;font-weight:600;white-space:nowrap">${body[0]}</div><div style="font-size:11px;color:${faint(50)}">now</div></div><div>${body[1]}</div></div></div>`;
const notification = (name, body, doc) => ({
  name,
  surface: "desktop-shell/System notifications",
  doc,
  width: 480,
  height: 96,
  markup: screen(note(body)),
  actions: claims(["notification.open"]),
});

const dock = (name, { icon = DAY, badge, up = 0, drop = false, doc } = {}) => {
  const tile = (left, colour) => `<div style="position:absolute;left:${left}px;top:13px;width:42px;height:42px;border-radius:11px;background:${colour}"></div>`;
  const running = '<div style="position:absolute;left:97px;top:59px;width:4px;height:4px;border-radius:2px;background:currentColor;opacity:0.6"></div>';
  const count =
    badge === undefined
      ? ""
      : `<div style="position:absolute;left:112px;top:${4 - up}px;min-width:20px;height:20px;line-height:20px;border-radius:10px;background:#ff3b30;color:#ffffff;text-align:center;font-size:12px">${String(badge)}</div>`;
  const file = drop
    ? `<div style="position:absolute;left:104px;top:-44px;width:52px;height:42px;border-radius:7px;background:#5eb8f5;opacity:0.85"></div><div style="position:absolute;left:92px;top:2px;padding:0 6px;border-radius:4px;background:#0a7aff;color:#ffffff;font-size:11px">bakery-site</div>`
    : "";
  return {
    name,
    surface: "desktop-shell/Dock icon",
    ...(doc === undefined ? {} : { doc }),
    width: 360,
    height: 180,
    markup: screen(
      `<div style="position:absolute;left:50px;top:92px;width:260px;height:68px;box-sizing:border-box;border-radius:22px;${GLASS}">${tile(16, faint(16))}${tile(136, faint(10))}${tile(194, faint(16))}<div data-id="dock.activate" style="position:absolute;left:72px;top:${8 - up}px;width:52px;height:52px">${appIcon(52, icon)}</div>${running}${count}${file}</div>`,
    ),
    actions: drop ? { "dock.open-path": at("dock.activate") } : claims(["dock.activate"]),
  };
};

const folder = `<svg width="18" height="15" viewBox="0 0 18 15" style="flex:none"><path d="M1 3a2 2 0 0 1 2-2h3.500l1.800 2H15a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2Z" fill="#5eb8f5"/></svg>`;
const place = (label, on = false) =>
  `<div style="display:flex;align-items:center;gap:7px;height:26px;padding:0 8px;border-radius:7px;background:${on ? faint(10) : "transparent"}">${folder}<div>${label}</div></div>`;
const PICKER = screen(
  `<div style="position:relative;width:720px;height:430px;border-radius:20px;overflow:hidden;box-sizing:border-box;${GLASS}">
<div style="position:absolute;left:8px;top:8px;width:168px;height:412px;box-sizing:border-box;padding:12px 8px;border-radius:14px;background:${faint(5)}"><div style="padding:0 8px 6px;font-size:11px;font-weight:600;color:${faint(50)}">Favorites</div>${["Applications", "Desktop", "Documents", "Downloads"].map((label) => place(label)).join("")}${place("Developer", true)}</div>
<div style="position:absolute;left:188px;top:14px;width:516px;height:28px;display:flex;align-items:center;justify-content:center;font-weight:600">Developer</div>
<div style="position:absolute;left:188px;top:52px;width:516px;height:312px;box-sizing:border-box;padding:8px;border-top:1px solid ${faint(10)};border-bottom:1px solid ${faint(10)}">${["bakery-site", "field-notes"].map((label) => place(label)).join("")}${place("nyte", true)}</div>
<div data-id="folder-picker.cancel" style="position:absolute;left:534px;top:384px;width:80px;height:28px;line-height:28px;text-align:center;border-radius:14px;font-weight:500;background:${faint(10)}">Cancel</div>
<div data-id="folder-picker.choose" style="position:absolute;left:624px;top:384px;width:80px;height:28px;line-height:28px;text-align:center;border-radius:14px;font-weight:500;background:#0a7aff;color:#ffffff">Open</div>
</div>`,
  "display:flex;align-items:center;justify-content:center",
);

export default [
  nyte("menubar-app", "Nyte", appMenu("Check for Updates…"), { doc: "Install Command-Line Tool… shows in the packaged app only." }),
  nyte("menubar-app-updating", "Nyte", appMenu("Downloading Update…", true), {
    doc: "Also disabled as Checking for Updates… and Restarting…",
    ids: ["menubar.app.updates"],
  }),
  nyte("menubar-app-ready", "Nyte", appMenu("Restart to Update…"), { doc: "Reads Update Available… when the download failed.", ids: ["menubar.app.updates"] }),
  nyte(
    "menubar-file",
    "File",
    [
      row("menubar.file.new-window", "New Window", "⇧⌘N"),
      row("menubar.file.new-chat", "New Chat", "⌘N"),
      LINE,
      row("menubar.file.split-right", "Split Right", "⌘D"),
      row("menubar.file.split-down", "Split Down", "⇧⌘D"),
      row("menubar.file.close-pane", "Close Pane", "⌘W"),
      row("menubar.file.close-window", "Close Window", "⇧⌘W"),
    ],
    { doc: "With one pane, Close Pane stays enabled and does nothing." },
  ),
  nyte(
    "menubar-edit",
    "Edit",
    editMenu((id) => `menubar.edit.${id}`),
    { doc: "macOS adds its own items below, such as Emoji & Symbols." },
  ),
  nyte("menubar-view", "View", [
    row("menubar.view.nyte-code", "Nyte Code", "⌃⇧2"),
    LINE,
    row("menubar.view.sidebar", "Toggle Sidebar", "⌘B"),
    row("menubar.view.search", "Search", "⌘K"),
    row("menubar.view.focus-composer", "Focus Composer", "⌘L"),
    LINE,
    row("menubar.view.next-chat", "Next Chat", "⇧⌘]"),
    row("menubar.view.previous-chat", "Previous Chat", "⇧⌘["),
    row("menubar.view.next-needing-you", "Next Chat That Needs You", "⇧⌘J"),
    LINE,
    row("menubar.view.actual-size", "Actual Size", "⌘0"),
    row("menubar.view.zoom-in", "Zoom In", "⌘+"),
    row("menubar.view.zoom-out", "Zoom Out", "⌘-"),
    LINE,
    row("menubar.view.reload", "Reload", "⌘R"),
    row("menubar.view.force-reload", "Force Reload", "⇧⌘R"),
    row("menubar.view.devtools", "Toggle Developer Tools", "⌥⌘I"),
    LINE,
    row("menubar.view.fullscreen", "Toggle Full Screen", "⌃⌘F"),
  ]),
  nyte(
    "menubar-window",
    "Window",
    [row("menubar.window.minimize", "Minimize", "⌘M"), row("menubar.window.zoom", "Zoom"), LINE, row("menubar.window.front", "Bring All to Front")],
    { doc: "macOS adds its tiling items, and lists the open windows." },
  ),
  inWindow(
    "Nyte window menu bar",
    "menubar-windows",
    ["File", "Edit", "View", "Window", "Help"],
    [
      [
        "File",
        [
          row("menubar.file.new-window", "New Window", "Ctrl+Shift+N"),
          row("menubar.file.new-chat", "New Chat", "Ctrl+N"),
          LINE,
          row("menubar.file.split-right", "Split Right", "Ctrl+D"),
          row("menubar.file.split-down", "Split Down", "Ctrl+Shift+D"),
          row("menubar.file.close-pane", "Close Pane", "Ctrl+W"),
          LINE,
          row("menubar.app.updates", "Check for Updates…"),
          LINE,
          row("menubar.app.settings", "Settings…", "Ctrl+,"),
          row("menubar.app.quit", "Exit"),
        ],
      ],
    ],
    { doc: "On Windows, with the window's own menu bar. Linux adds Install Command-Line Tool… here." },
  ),
  inWindow(
    "Nyte window menu bar",
    "menubar-windows-help",
    ["File", "Edit", "View", "Window", "Help"],
    [["Help", [row("menubar.app.about", "About Nyte"), row("menubar.app.updates", "Check for Updates…")]]],
  ),

  code(
    "code-menubar-app",
    "Nyte",
    [row("code-menubar.app.about", "About Nyte"), LINE, row("code-menubar.app.settings", "Settings…", "⌘,"), LINE, group("code-menubar.app.system", ...SYSTEM)],
    { doc: "About opens the system panel, not Nyte's own dialog." },
  ),
  code("code-menubar-file", "File", [
    row("code-menubar.file.new-file", "New File…", "⌘N"),
    row("code-menubar.file.new-window", "New Window", "⇧⌘N"),
    LINE,
    row("code-menubar.file.open-folder", "Open Folder…", "⌘O"),
    row("code-menubar.file.open-file", "Open File…"),
    LINE,
    row("code-menubar.file.save", "Save", "⌘S"),
    LINE,
    row("code-menubar.file.close-tab", "Close Tab", "⌘W"),
    row("code-menubar.file.close-window", "Close Window", "⇧⌘W"),
  ]),
  code("code-menubar-edit", "Edit", [
    group(
      "code-menubar.edit.standard",
      row(null, "Undo", "⌘Z"),
      row(null, "Redo", "⇧⌘Z"),
      LINE,
      row(null, "Cut", "⌘X"),
      row(null, "Copy", "⌘C"),
      row(null, "Paste", "⌘V"),
      row(null, "Select All", "⌘A"),
    ),
    LINE,
    row("code-menubar.edit.find", "Find…", "⌘F"),
    row("code-menubar.edit.replace", "Find and Replace…", "⌥⌘F"),
    row("code-menubar.edit.format", "Format Document", "⌥⇧F"),
  ]),
  code("code-menubar-view", "View", [
    row("code-menubar.view.nyte", "Nyte", "⌃⇧1"),
    LINE,
    row("code-menubar.view.palette", "Command Palette…", "⇧⌘P"),
    LINE,
    row("code-menubar.view.sidebar", "Toggle Sidebar", "⌘B"),
    row("code-menubar.view.files", "Files"),
    row("code-menubar.view.search", "Search", "⇧⌘F"),
    row("code-menubar.view.changes", "Changes"),
    row("code-menubar.view.outline", "Outline"),
    LINE,
    row("code-menubar.view.problems", "Problems", "⇧⌘M"),
    row("code-menubar.view.terminal", "Terminal", "⌃`"),
    row("code-menubar.view.chat", "Chat", "⌥⌘B"),
    LINE,
    row("code-menubar.view.split-right", "Split Right", "⌘\\"),
    row("code-menubar.view.split-down", "Split Down"),
    row("code-menubar.view.zoom-pane", "Zoom Pane"),
    row("code-menubar.view.close-pane", "Close Pane"),
    LINE,
    group("code-menubar.view.reload", row(null, "Reload", "⌘R"), row(null, "Force Reload", "⇧⌘R"), row(null, "Toggle Developer Tools", "⌥⌘I")),
    LINE,
    row("code-menubar.view.actual-size", "Actual Size", "⌘0"),
    row("code-menubar.view.zoom-in", "Zoom In", "⌘+"),
    row("code-menubar.view.zoom-out", "Zoom Out", "⌘-"),
    LINE,
    row("code-menubar.view.fullscreen", "Toggle Full Screen", "⌃⌘F"),
  ]),
  code("code-menubar-go", "Go", [
    row("code-menubar.go.file", "Go to File…", "⌘P"),
    row("code-menubar.go.symbol", "Go to Symbol…", "⇧⌘O"),
    row("code-menubar.go.workspace-symbol", "Go to Symbol in Workspace…", "⌘T"),
    row("code-menubar.go.line", "Go to Line…", "⌃G"),
    LINE,
    row("code-menubar.go.definition", "Go to Definition", "F12"),
    row("code-menubar.go.type-definition", "Go to Type Definition"),
    row("code-menubar.go.implementations", "Go to Implementations", "⌘F12"),
    row("code-menubar.go.references", "Find All References", "⇧F12"),
    row("code-menubar.go.call-hierarchy", "Show Call Hierarchy"),
  ]),
  code("code-menubar-window", "Window", [row(null, "Minimize", "⌘M"), row(null, "Zoom"), LINE, row(null, "Bring All to Front")], {
    doc: "Electron's own Window menu. macOS adds its tiling items, and lists the open windows.",
    options: { id: "code-menubar.window.standard" },
    ids: ["code-menubar.window.standard"],
  }),
  inWindow("Nyte Code window menu bar", "code-menubar-windows", CODE_MENUS.slice(1), [
    [
      "File",
      [
        row("code-menubar.file.new-file", "New File…", "Ctrl+N"),
        row("code-menubar.file.new-window", "New Window", "Ctrl+Shift+N"),
        LINE,
        row("code-menubar.file.open-folder", "Open Folder…", "Ctrl+O"),
        row("code-menubar.file.open-file", "Open File…"),
        LINE,
        row("code-menubar.file.save", "Save", "Ctrl+S"),
        LINE,
        row("code-menubar.file.close-tab", "Close Tab", "Ctrl+W"),
        LINE,
        row("code-menubar.app.settings", "Settings…", "Ctrl+,"),
        row(null, "Exit"),
      ],
    ],
  ]),

  settings(
    "settings-menubar-app",
    "Nyte",
    [
      row("settings-menubar.app.about", "About Nyte"),
      row("settings-menubar.app.updates", "Check for Updates…"),
      LINE,
      row("settings-menubar.app.settings", "Settings…", "⌘,"),
      LINE,
      group("settings-menubar.app.system", ...SYSTEM),
    ],
    { doc: "The update label never changes here, and has no icon." },
  ),
  settings("settings-menubar-file", "File", [row("settings-menubar.file.close", "Close Window", "⌘W")]),
  settings("settings-menubar-edit", "Edit", editMenu(), { options: { id: "settings-menubar.edit" }, ids: ["settings-menubar.edit"] }),
  settings("settings-menubar-view", "View", [row(null, "Reload", "⌘R"), row(null, "Force Reload", "⇧⌘R"), row(null, "Toggle Developer Tools", "⌥⌘I")], {
    options: { id: "settings-menubar.view" },
    ids: ["settings-menubar.view"],
  }),
  settings("settings-menubar-window", "Window", [row(null, "Minimize", "⌘M"), row(null, "Zoom")], {
    doc: "macOS adds its tiling items, and lists the open windows.",
    options: { id: "settings-menubar.window" },
    ids: ["settings-menubar.window"],
  }),
  inWindow("Settings window menu bar", "settings-menubar-windows", SETTINGS_MENUS.slice(1), [
    [
      "File",
      [row("settings-menubar.file.close", "Close Window", "Ctrl+W"), LINE, row("settings-menubar.app.settings", "Settings…", "Ctrl+,"), row(null, "Exit")],
    ],
  ]),

  extra("tray-running", "Running", { chats: WORK, doc: "Both lines of a chat are one item. The icon's tooltip is Nyte Server: Running." }),
  extra("tray-more-chats", "Running", {
    chats: [
      ...WORK,
      ["Regenerate the API schema", "Working for 12 min"],
      ["Order form validation", "Working for 1 hr"],
      ["Compress the bread photos", "Working for 2 hr"],
    ],
    more: 2,
    doc: "Five chats at most, those waiting for you first.",
  }),
  extra("tray-idle", "Running"),
  extra("tray-restarting", "Restarting", { versions: "Nyte Server 0.4.3" }),
  extra("tray-issues", "Running with Issues", {
    issues: ["The server's engine isn't running", "Server update available"],
    versions: "Nyte Server 0.4.3",
    updates: "Restart to Update…",
  }),
  extra("tray-stopped", "Stopped", { issues: ["Nyte couldn't start the server"], start: true, versions: "App and server" }),

  dock("dock-badge", { badge: 2, doc: "The badge counts chats and questions that wait for you." }),
  dock("dock-plain", { doc: "Nothing waits, the server is away, or the badge is off in Notifications." }),
  dock("dock-bouncing", { badge: 1, up: 26, doc: "A new question came while no Nyte window had focus. It bounces until one does." }),
  dock("dock-night", { icon: NIGHT, badge: 2, doc: "The icon in dark mode." }),
  dock("dock-drop", { drop: true, doc: "A folder dropped on the icon opens in Nyte or Nyte Code, by the Open In setting." }),

  notification("notification-waiting", ["Review the release flow", "Needs your answer"], "With sound."),
  notification("notification-failed", ["Chart usage by day", "Failed"], "With sound."),
  notification("notification-done", ["Benchmark cold start", "Done"], "Silent, and off by default."),

  update(
    "update-dialog-ready",
    {
      message: "Nyte 0.4.5 is ready to install",
      detail: "Nyte restarts without stopping 2 running chats and 1 job.",
      buttons: [
        ["update-dialog.restart", "Restart to Update"],
        ["update-dialog.later", "Later"],
      ],
    },
    { doc: "With nothing running, only the title shows." },
  ),
  update("update-dialog-current", { message: "Nyte 0.4.4 is up to date", buttons: UPDATE_OK }),
  update(
    "update-dialog-staged",
    {
      message: "Nyte 0.4.5 is ready to install",
      detail: "Built from 28a7e50 with changes. The server keeps running.",
      buttons: [
        ["update-dialog.staged-restart", "Restart to Update"],
        ["update-dialog.staged-later", "Later"],
      ],
    },
    { doc: "For a build made on this Mac." },
  ),
  update(
    "update-dialog-check-failed",
    { message: "Couldn't check for updates", detail: "net::ERR_INTERNET_DISCONNECTED", buttons: UPDATE_OK, trouble: true },
    { doc: "The cause is the updater's own words." },
  ),
  update("update-dialog-download-failed", { message: "Couldn't download Nyte 0.4.5", detail: "sha512 checksum mismatch", buttons: UPDATE_OK, trouble: true }),
  update(
    "update-dialog-unavailable",
    { message: "Updates unavailable", detail: "NYTE_OFFLINE is set. Disable it and restart Nyte to check for updates.", buttons: UPDATE_OK },
    { doc: "A development build and a Linux build that isn't the AppImage say so instead. Its button is macOS's own." },
  ),

  quit("quit-dialog", {
    message: "Quit Nyte without saving?",
    detail: UNSAVED,
    buttons: [
      ["quit-dialog.confirm", "Quit Nyte"],
      ["quit-dialog.cancel", "Cancel"],
    ],
    main: 1,
    trouble: true,
  }),
  quit("restart-dialog", {
    message: "Restart Nyte without saving?",
    detail: UNSAVED,
    buttons: [
      ["quit-dialog.confirm", "Restart Nyte"],
      ["quit-dialog.cancel", "Cancel"],
    ],
    main: 1,
    trouble: true,
  }),

  {
    name: "folder-picker",
    surface: "desktop-shell/Folder picker",
    doc: "macOS's own panel. It starts at the open chat's folder.",
    width: 800,
    height: 500,
    markup: PICKER,
    actions: claims(["folder-picker.choose", "folder-picker.cancel"]),
  },

  cli(
    "cli-dialog-installed",
    {
      message: "Installed the nyte command.",
      detail: "/Users/sam/.nyte/bin/nyte runs this app's nyte. Nyte put it on your PATH in /Users/sam/.zshrc; open a new terminal to use it.",
      buttons: [["cli-dialog.dismiss", "OK"]],
    },
    { doc: "The detail says where the command is and whether your shell finds it. The button is macOS's own." },
  ),
  cli("cli-dialog-failed", {
    message: "Couldn't install the nyte command",
    detail: "EACCES: permission denied, mkdir '/Users/sam/.nyte/bin'",
    buttons: [["cli-dialog.dismiss", "OK"]],
    trouble: true,
  }),

  failure(
    "error-box-open",
    {
      message: "Couldn't open bakery-site",
      detail: "ENOENT: no such file or directory, stat '/Users/sam/Developer/bakery-site'",
      buttons: [["error-box.dismiss", "OK"]],
      trouble: true,
    },
    { doc: "The button is macOS's own." },
  ),
  failure(
    "error-box-stop",
    { message: "Couldn't stop the Nyte server", detail: "The server didn't answer in time.", buttons: [["error-box.dismiss", "OK"]], trouble: true },
    { doc: "Nyte then quits." },
  ),
];
