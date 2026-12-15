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
  it("centers traffic lights on the card's header row across zoom factors", () => {
    expect(macOSTrafficLightPosition(1, "24.6.0")).toEqual({ x: 13, y: 18 });
    expect(macOSTrafficLightPosition(1, "25.0.0")).toEqual({ x: 14, y: 19 });
    expect(macOSTrafficLightPosition(1.5, "25.0.0")).toEqual({ x: 14, y: 32 });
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
      "New Tab",
      "Reopen Closed Tab",
      "Close Tab",
      "Split Right",
      "Split Down",
      "Close Pane",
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
