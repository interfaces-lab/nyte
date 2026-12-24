// Menus and message boxes as macOS draws them, for surfaces the app hands to Electron. The look is shell-native.mjs's.
import { readFileSync } from "node:fs";

const icon = `data:image/png;base64,${readFileSync(new URL("../../../../../apps/desktop/resources/icon-day.png", import.meta.url)).toString("base64")}`;
const INK = "var(--nyte-content-primary)";
const faint = (share) => `color-mix(in srgb, ${INK} ${share}%, transparent)`;
const GLASS = `background:var(--nyte-bg-elevated);border:1px solid ${faint(14)};box-shadow:0 12px 36px rgba(0,0,0,0.24)`;
const screen = (body, more = "") =>
  `<div style="position:relative;width:100%;height:100vh;overflow:hidden;box-sizing:border-box;background:var(--nyte-bg-chrome);color:${INK};font-family:-apple-system,system-ui,sans-serif;font-size:13px;line-height:16px;${more}">${body}</div>`;

export const LINE = "line";
/** A menu's row: its ID in the inventory, or null for one the inventory leaves out, its label and its keys. */
export const row = (id, label, keys = "", { off = false, checked, sub = false } = {}) => ({ id, label, keys, off, checked, sub });

const drawRow = ({ id, label, keys, off, checked, sub }, gutter) =>
  `<div${id === null ? "" : ` data-id="${id}"`} style="display:flex;align-items:center;gap:7px;height:24px;padding:0 10px;box-sizing:border-box;border-radius:8px;color:${off ? faint(32) : INK}">${
    gutter ? `<div style="width:12px;flex:none">${checked === true ? "✓" : ""}</div>` : ""
  }<div style="flex:1;white-space:nowrap">${label}</div><div style="white-space:nowrap;padding-left:28px;color:${faint(45)}">${sub ? "›" : keys}</div></div>`;
const drawMenu = (rows, { left, top, width }) =>
  `<div style="position:absolute;left:${left}px;top:${top}px;width:${width}px;padding:5px;box-sizing:border-box;border-radius:13px;${GLASS}">${rows
    .map((one) => (one === LINE ? `<div style="height:1px;margin:5px 10px;background:${faint(12)}"></div>` : drawRow(one, rows.some(({ checked }) => checked !== undefined))))
    .join("")}</div>`;
const heightOf = (rows) => rows.reduce((sum, one) => sum + (one === LINE ? 11 : 24), 12);
const claims = (rows) => Object.fromEntries(rows.flatMap((one) => (one === LINE || one.id === null ? [] : [[one.id, `[data-id="${one.id}"]`]])));

const HEADS = { Nyte: 53, File: 42, Edit: 44, View: 49, Go: 39, Window: 68 };
/** The menu bar with one menu open. Only the Mac's has the app's own menu. */
export const menuBar = (opened, rows, mac = true) => {
  let left = 16;
  let at = 0;
  const heads = Object.entries(HEADS).filter(([name]) => mac || name !== "Nyte").map(([name, width]) => {
    if (name === opened) at = left;
    const head = `<div style="position:absolute;left:${left}px;top:3px;width:${width}px;height:24px;line-height:24px;text-align:center;border-radius:12px;font-weight:${name === "Nyte" ? 700 : 500};background:${name === opened ? faint(12) : "transparent"}">${name}</div>`;
    left += width;
    return head;
  });
  return { width: 640, height: heightOf(rows) + 64, markup: screen(`${heads.join("")}${drawMenu(rows, { left: at, top: 34, width: 290 })}`), actions: claims(rows) };
};

/** A menu that opens where the app asks. */
export const popup = (rows) => ({ width: 320, height: heightOf(rows) + 48, markup: screen(drawMenu(rows, { left: 24, top: 24, width: 260 })), actions: claims(rows) });

/** A message box. Buttons are in the order the app gives them, and macOS puts the first at the right. */
export const messageBox = ({ message, detail = "", buttons }) => ({
  width: 420,
  height: 300,
  markup: screen(
    `<div style="width:276px;padding:18px 16px 16px;box-sizing:border-box;border-radius:24px;${GLASS};display:flex;flex-direction:column"><img src="${icon}" style="display:block;width:64px;height:64px;margin:-4px 0 0 -4px"><div style="margin-top:12px;font-weight:700">${message}</div>${
      detail === "" ? "" : `<div style="margin-top:6px;font-size:11px;line-height:14px">${detail}</div>`
    }<div style="display:flex;gap:8px;margin-top:16px">${buttons
      .map(([id, label], index) => `<div data-id="${id}" style="flex:1;height:28px;line-height:28px;text-align:center;border-radius:14px;font-weight:500;${index === 0 ? "background:#0a7aff;color:#ffffff" : `background:${faint(10)}`}">${label}</div>`)
      .toReversed()
      .join("")}</div></div>`,
    "display:flex;align-items:center;justify-content:center",
  ),
  actions: claims(buttons.map(([id]) => ({ id }))),
});
