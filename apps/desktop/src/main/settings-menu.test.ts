import type { MenuItemConstructorOptions } from "electron";
import { expect, test, vi } from "vitest";
import { settingsMenuTemplate } from "./settings-menu.ts";

function items(menu: readonly MenuItemConstructorOptions[]): MenuItemConstructorOptions[] {
  return menu.flatMap((item) => [
    item,
    ...(Array.isArray(item.submenu) ? items(item.submenu) : []),
  ]);
}

test("in the Settings window, ⌘W closes the window and no chat or editor command is in reach", () => {
  for (const platform of ["darwin", "linux"] as const) {
    const all = items(
      settingsMenuTemplate({
        platform,
        name: "Nyte",
        about: vi.fn(),
        checkForUpdates: vi.fn(),
        openSettings: vi.fn(),
        openLink: vi.fn(),
      }),
    );
    const byKey = (accelerator: string) => all.filter((item) => item.accelerator === accelerator);

    expect(byKey("CommandOrControl+W").map((item) => item.role)).toEqual(["close"]);
    expect(byKey("CommandOrControl+N")).toEqual([]);
    expect(byKey("CommandOrControl+,")).toHaveLength(1);
  }
});
