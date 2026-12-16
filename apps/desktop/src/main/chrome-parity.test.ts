import { describe, expect, it, vi } from "vitest";
import type { MenuItemConstructorOptions } from "electron";
import { applicationMenuTemplate } from "./app-menu-template.ts";
import { macOSTrafficLightPosition } from "./traffic-lights.ts";

function submenuItems(
  template: readonly MenuItemConstructorOptions[],
  labelOrRole: string,
): readonly MenuItemConstructorOptions[] {
  const entry = template.find((item) => item.label === labelOrRole || item.role === labelOrRole);

  return Array.isArray(entry?.submenu) ? entry.submenu : [];
}

describe("macOS traffic lights", () => {
  it("centers the close light 25px in and 25 of the page's pixels down, whatever the lights' size and the zoom", () => {
    expect(macOSTrafficLightPosition(1, "24.6.0")).toEqual({ x: 17, y: 17 });
    expect(macOSTrafficLightPosition(1, "25.0.0")).toEqual({ x: 18, y: 18 });
    expect(macOSTrafficLightPosition(1.5, "25.0.0")).toEqual({ x: 18, y: 31 });
  });
});

describe("application menu template", () => {
  it("builds the macOS menu with the chat window's commands and the switch to Nyte Code", () => {
    const dispatch = vi.fn();
    const newWindow = vi.fn();
    const checkForUpdates = vi.fn();
    const template = applicationMenuTemplate({
      platform: "darwin",
      name: "Nyte",
      dispatch,
      newWindow,
      checkForUpdates,
    });

    const appSubmenu = submenuItems(template, "Nyte");
    expect(appSubmenu.some((item) => item.label === "About Nyte")).toBe(true);

    const fileSubmenu = submenuItems(template, "File");
    expect(fileSubmenu.map((item) => item.label).filter(Boolean)).toEqual([
      "New Window",
      "New Chat",
      "Split Right",
      "Split Down",
      "Close Pane",
    ]);
    expect(
      fileSubmenu.flatMap((item) =>
        item.accelerator === undefined ? [] : [[item.label ?? item.role, item.accelerator]],
      ),
    ).toEqual([
      ["New Window", "Shift+CommandOrControl+N"],
      ["New Chat", "CommandOrControl+N"],
      ["Split Right", "CommandOrControl+D"],
      ["Split Down", "Shift+CommandOrControl+D"],
      ["Close Pane", "CommandOrControl+W"],
      ["close", "Shift+CommandOrControl+W"],
    ]);

    const viewSubmenu = submenuItems(template, "View");
    expect(viewSubmenu.map((item) => item.label).filter(Boolean)).toEqual([
      "Nyte Code",
      "Toggle Sidebar",
      "Search",
      "Focus Composer",
      "Actual Size",
      "Zoom In",
      "Zoom Out",
    ]);
    expect(viewSubmenu.some((item) => item.role === "toggleDevTools")).toBe(true);
  });

  it("includes About and Check for Updates in Help on non-macOS", () => {
    const template = applicationMenuTemplate({
      platform: "linux",
      name: "Nyte",
      dispatch: vi.fn(),
      newWindow: vi.fn(),
      checkForUpdates: vi.fn(),
    });

    const helpSubmenu = submenuItems(template, "help");
    expect(helpSubmenu.map((item) => item.label)).toEqual(["About Nyte", "Check for Updates…"]);
  });
});
