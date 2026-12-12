import type { App, BaseWindow, WebContents } from "electron";
import type { BrowserKey } from "../../shared/browser-contract.ts";
import { shortcutCharacter } from "../../shared/browser-shortcuts.ts";

const ACCELERATOR_KEYS = new Map([
  ["plus", "+"],
  ["space", " "],
  ["esc", "escape"],
  ["return", "enter"],
  ["up", "arrowup"],
  ["down", "arrowdown"],
  ["left", "arrowleft"],
  ["right", "arrowright"],
]);

const CODE_KEYS = new Map([
  ["Minus", "-"],
  ["Equal", "="],
  ["BracketLeft", "["],
  ["BracketRight", "]"],
  ["Backquote", "`"],
  ["Comma", ","],
  ["Period", "."],
  ["Slash", "/"],
  ["Backslash", "\\"],
  ["Semicolon", ";"],
  ["Quote", "'"],
]);

export function acceleratorMatches(accelerator: string, key: BrowserKey, mac: boolean): boolean {
  const parts = accelerator.toLowerCase().split("+");
  const name = parts.pop() ?? "";
  const has = (...names: string[]): boolean => parts.some((part) => names.includes(part));
  const primary = has("commandorcontrol", "cmdorctrl");

  if (
    key.metaKey !== (has("command", "cmd", "super", "meta") || (mac && primary)) ||
    key.ctrlKey !== (has("control", "ctrl") || (!mac && primary)) ||
    key.altKey !== has("alt", "option") ||
    key.shiftKey !== has("shift")
  ) {
    return false;
  }
  const wanted = ACCELERATOR_KEYS.get(name) ?? name;
  const character = shortcutCharacter(key);

  if (character !== undefined) return character === wanted;

  return key.key.toLowerCase() === wanted || CODE_KEYS.get(key.code) === wanted;
}

interface KeyMenu<Item> {
  readonly items: readonly Item[];
}

interface KeyMenuItem<Item> {
  readonly enabled: boolean;
  readonly visible: boolean;
  readonly accelerator: string | null | undefined;
  readonly registerAccelerator?: boolean;
  readonly submenu?: KeyMenu<Item> | null;
}

export function menuItemForKey<Item extends KeyMenuItem<Item>>(
  menu: KeyMenu<Item>,
  key: BrowserKey,
  mac: boolean,
): Item | undefined {
  for (const item of menu.items) {
    if (!item.enabled || !item.visible || item.registerAccelerator === false) continue;
    const nested = item.submenu ? menuItemForKey(item.submenu, key, mac) : undefined;

    if (nested !== undefined) return nested;
    const accelerator = item.accelerator ?? "";

    if (accelerator !== "" && acceleratorMatches(accelerator, key, mac)) return item;
  }

  return undefined;
}

export function menuItemRepeats(item: { readonly id: string }): boolean {
  return item.id === "zoom-in" || item.id === "zoom-out";
}

export interface MenuRoleTarget {
  readonly app: Pick<App, "quit" | "hide">;
  readonly window: Pick<BaseWindow, "minimize" | "close" | "isFullScreen" | "setFullScreen">;
  readonly contents: Pick<
    WebContents,
    "undo" | "redo" | "cut" | "copy" | "paste" | "pasteAndMatchStyle" | "selectAll"
  >;
  readonly sendAction: (action: string) => void;
}

export function performMenuRole(role: string, target: MenuRoleTarget): boolean {
  switch (role.toLowerCase()) {
    case "quit":
      target.app.quit();

      return true;
    case "hide":
      target.app.hide();

      return true;
    case "hideothers":
      target.sendAction("hideOtherApplications:");

      return true;
    case "minimize":
      target.window.minimize();

      return true;
    case "close":
      target.window.close();

      return true;
    case "togglefullscreen":
      target.window.setFullScreen(!target.window.isFullScreen());

      return true;
    case "undo":
      target.contents.undo();

      return true;
    case "redo":
      target.contents.redo();

      return true;
    case "cut":
      target.contents.cut();

      return true;
    case "copy":
      target.contents.copy();

      return true;
    case "paste":
      target.contents.paste();

      return true;
    case "pasteandmatchstyle":
      target.contents.pasteAndMatchStyle();

      return true;
    case "selectall":
      target.contents.selectAll();

      return true;
    default:
      return false;
  }
}
