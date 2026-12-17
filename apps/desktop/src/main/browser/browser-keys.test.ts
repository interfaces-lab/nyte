import { expect, test } from "vitest";
import type { BrowserKey } from "../../shared/browser-contract.ts";
import { acceleratorMatches, menuItemForKey } from "./browser-keys.ts";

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
