import { describe, expect, test, vi } from "vitest";
import { helpMenu } from "./standard-menus.ts";

const OPTIONS = {
  name: "Nyte",
  about: vi.fn(),
  checkForUpdates: vi.fn(),
  openSettings: vi.fn(),
  openLink: vi.fn(),
};

const labels = (platform: NodeJS.Platform): readonly (string | undefined)[] => {
  const submenu = helpMenu({ ...OPTIONS, platform }).submenu;

  return Array.isArray(submenu) ? submenu.map((item) => item.label ?? item.type) : [];
};

describe("helpMenu", () => {
  test("on macOS holds only the docs, and elsewhere the update item and About too", () => {
    expect(labels("darwin")).toEqual(["Nyte Help"]);
    expect(labels("linux")).toEqual(["Nyte Help", "separator", "Check for Updates…", "About Nyte"]);
  });
});
