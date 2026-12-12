import { expect, test } from "vitest";
import type { BrowserKey } from "../../shared/browser-contract.ts";
import {
  acceleratorMatches,
  menuItemForKey,
  menuItemRepeats,
  performMenuRole,
} from "./browser-keys.ts";
import type { MenuRoleTarget } from "./browser-keys.ts";

test("a key a page forwards runs the menu item a native key equivalent would", () => {
  const key = (init: Partial<BrowserKey> & Pick<BrowserKey, "key" | "code">): BrowserKey => ({
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    metaKey: false,
    repeat: false,
    ...init,
  });

  const reload = key({ key: "r", code: "KeyR", metaKey: true });
  const hardReload = key({ key: "R", code: "KeyR", metaKey: true, shiftKey: true });
  const dvorakP = key({ key: "p", code: "KeyR", metaKey: true });

  for (const row of [
    { accelerator: "CommandOrControl+R", key: reload, mac: true, matches: true },
    { accelerator: "CommandOrControl+R", key: reload, mac: false, matches: false },
    { accelerator: "CommandOrControl+R", key: hardReload, mac: true, matches: false },
    { accelerator: "Shift+CmdOrCtrl+R", key: hardReload, mac: true, matches: true },
    {
      accelerator: "CommandOrControl+Q",
      key: key({ key: "q", code: "KeyQ", ctrlKey: true }),
      mac: false,
      matches: true,
    },
    {
      accelerator: "Alt+Command+I",
      key: key({ key: "\u02C6", code: "KeyI", metaKey: true, altKey: true }),
      mac: true,
      matches: true,
    },
    {
      accelerator: "Shift+Control+`",
      key: key({ key: "~", code: "Backquote", ctrlKey: true, shiftKey: true }),
      mac: true,
      matches: true,
    },
    {
      accelerator: "CommandOrControl+[",
      key: key({ key: "ü", code: "BracketLeft", metaKey: true }),
      mac: true,
      matches: true,
    },
    {
      accelerator: "CommandOrControl+]",
      key: key({ key: "[", code: "BracketLeft", ctrlKey: true }),
      mac: false,
      matches: false,
    },
    { accelerator: "CommandOrControl+R", key: dvorakP, mac: true, matches: false },
    { accelerator: "CommandOrControl+P", key: dvorakP, mac: true, matches: true },
  ]) {
    expect(
      acceleratorMatches(row.accelerator, row.key, row.mac),
      `${row.accelerator} ${row.key.key}/${row.key.code} mac=${String(row.mac)}`,
    ).toBe(row.matches);
  }
});

test("held keys repeat only zoom", () => {
  expect(
    ["zoom-in", "zoom-out", "reload", "close-tab"].filter((id) => menuItemRepeats({ id })),
  ).toEqual(["zoom-in", "zoom-out"]);
});

test("a forwarded key performs the native role a click leaves to AppKit", () => {
  const calls: string[] = [];
  let fullScreen = false;

  const record = (name: string) => (): void => {
    calls.push(name);
  };

  const target: MenuRoleTarget = {
    app: { quit: record("quit"), hide: record("hide") },
    window: {
      minimize: record("minimize"),
      close: record("close"),
      isFullScreen: () => fullScreen,
      setFullScreen: (flag) => {
        fullScreen = flag;
        calls.push(`fullscreen ${String(flag)}`);
      },
    },
    contents: {
      undo: record("undo"),
      redo: record("redo"),
      cut: record("cut"),
      copy: record("copy"),
      paste: record("paste"),
      pasteAndMatchStyle: record("pasteAndMatchStyle"),
      selectAll: record("selectAll"),
    },
    sendAction: (action) => calls.push(action),
  };

  for (const role of [
    "quit",
    "hide",
    "hideothers",
    "minimize",
    "close",
    "togglefullscreen",
    "togglefullscreen",
    "pasteandmatchstyle",
    "selectAll",
  ]) {
    expect(performMenuRole(role, target)).toBe(true);
  }

  expect(performMenuRole("services", target)).toBe(false);
  expect(performMenuRole("", target)).toBe(false);
  expect(calls).toEqual([
    "quit",
    "hide",
    "hideOtherApplications:",
    "minimize",
    "close",
    "fullscreen true",
    "fullscreen false",
    "pasteAndMatchStyle",
    "selectAll",
  ]);
});

test("a forwarded key finds its item in a menu shaped like Electron's at runtime", () => {
  interface FakeItem {
    readonly label: string;
    readonly enabled: boolean;
    readonly visible: boolean;
    readonly accelerator: string | null;
    readonly registerAccelerator?: boolean;
    readonly submenu: { readonly items: readonly FakeItem[] } | null;
  }

  const leaf = (label: string, accelerator: string | null, enabled = true): FakeItem => ({
    label,
    enabled,
    visible: true,
    accelerator,
    submenu: null,
  });

  const branch = (label: string, items: readonly FakeItem[]): FakeItem => ({
    label,
    enabled: true,
    visible: true,
    accelerator: null,
    submenu: { items },
  });

  const menu = {
    items: [
      branch("Nyte", [leaf("About Nyte", null), leaf("Quit Nyte", "CommandOrControl+Q")]),
      branch("View", [
        leaf("Reload", "CommandOrControl+R"),
        leaf("Zoom In", "CommandOrControl+Plus", false),
        { ...leaf("Split Right", "CommandOrControl+D"), registerAccelerator: false },
      ]),
    ],
  };

  const command = (key: string, code: string): BrowserKey => ({
    key,
    code,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    metaKey: true,
    repeat: false,
  });

  expect(menuItemForKey(menu, command("r", "KeyR"), true)?.label).toBe("Reload");
  expect(menuItemForKey(menu, command("q", "KeyQ"), true)?.label).toBe("Quit Nyte");
  expect(menuItemForKey(menu, command("+", "Equal"), true)).toBeUndefined();
  expect(menuItemForKey(menu, command("k", "KeyK"), true)).toBeUndefined();
  expect(menuItemForKey(menu, command("d", "KeyD"), true)).toBeUndefined();
});
