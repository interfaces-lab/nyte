import { describe, expect, it, vi } from "vitest";
import type { MenuItemConstructorOptions } from "electron";
import { applicationMenuTemplate } from "./app-menu-template.ts";
import { macOSTrafficLightPosition, macOSWindowButtonHeight } from "./traffic-lights.ts";

function submenuItems(
  template: readonly MenuItemConstructorOptions[],
  labelOrRole: string,
): readonly MenuItemConstructorOptions[] {
  const entry = template.find(
    (item) => item.label === labelOrRole || item.role === labelOrRole,
  );

  return Array.isArray(entry?.submenu) ? entry.submenu : [];
}

describe("macOS traffic lights", () => {
  it("computes button height for Sequoia/older (16px) and Tahoe/25+ (14px)", () => {
    expect(macOSWindowButtonHeight("24.6.0")).toBe(16);
    expect(macOSWindowButtonHeight("25.0.0")).toBe(14);
  });

  it("centers traffic lights vertically in the 40px titlebar across zoom factors", () => {
    expect(macOSTrafficLightPosition(1, "24.6.0")).toEqual({ x: 13, y: 12 });
    expect(macOSTrafficLightPosition(1, "25.0.0")).toEqual({ x: 14, y: 13 });
    expect(macOSTrafficLightPosition(1.5, "25.0.0")).toEqual({ x: 14, y: 23 });
  });
});

describe("application menu template", () => {
  it("builds macOS menu with exact chat-only commands and zero multi-app switcher items", () => {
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
    ]);

    const viewSubmenu = submenuItems(template, "View");
    expect(viewSubmenu.map((item) => item.label).filter(Boolean)).toEqual([
      "Toggle Sidebar",
      "Search",
      "Focus Composer",
      "Actual Size",
      "Zoom In",
      "Zoom Out",
    ]);
    expect(viewSubmenu.some((item) => item.role === "toggleDevTools")).toBe(true);

    const windowSubmenu = submenuItems(template, "windowMenu");
    expect(windowSubmenu.some((item) => item.label === "Code")).toBe(false);
    expect(windowSubmenu.some((item) => item.label === "Studio")).toBe(false);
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
    expect(helpSubmenu.map((item) => item.label)).toEqual([
      "About Nyte",
      "Check for Updates…",
    ]);
  });
});
