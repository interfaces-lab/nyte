import type { SettingsSetting } from "@nyte-ai/sdk/server";
import { expect, test } from "vitest";
import { placeSettings } from "./placement.ts";
import { readOpenSection, settingsNavigation, shownPage } from "./sections.ts";

function setting(id: string, change: Partial<SettingsSetting> = {}): SettingsSetting {
  return { id, title: id, type: "switch", source: "server", ...change };
}

const pages = placeSettings([
  setting("deploy.region", { section: "Deploy", source: "deploy", title: "Region" }),
  setting("terminal.theme", { section: "Terminal", type: "choice" }),
  setting("web.search", { section: "Web Search", source: "web", title: "Web search provider" }),
  setting("storage.snapshot_days", { section: "Storage", type: "integer" }),
  setting("notifications.enabled", { section: "Notifications" }),
  setting("push.apns", { section: "Push", type: "secret" }),
]).custom;

test("a server page shows the icon its declarer gave its section, else a gear", () => {
  const rows = settingsNavigation(pages, [{ title: "Web Search", icon: "search" }]).flatMap(
    (group) => group.entries,
  );

  expect(rows.find((row) => row.title === "Web Search")?.icon).toBe("search");
  expect(rows.find((row) => row.title === "Deploy")?.icon).toBe("settings");
});

test("the sidebar has This Mac, All Devices and Server, with the server's pages slotted in", () => {
  const groups = settingsNavigation(pages, []).map((group) => [
    group.title,
    group.entries.map((row) => row.title),
  ]);

  expect(groups).toEqual([
    ["This Mac", ["General", "Appearance", "Themes", "Editor", "Chats", "Updates", "Developer"]],
    ["All Devices", ["Agents", "Providers", "Secrets", "Web Search", "Notifications", "Push"]],
    ["Server", ["Server", "Storage", "Terminal", "Usage"]],
    [undefined, ["Deploy"]],
  ]);
});

test("each page says where its settings apply", () => {
  const scope = (title: string): string | undefined =>
    settingsNavigation(pages, [])
      .flatMap((group) => group.entries)
      .find((row) => row.title === title)?.scope;
  const shared = "Kept by the server, so every device paired with it shares these.";

  expect(scope("General")).toBe("Nyte and Nyte Code on this Mac.");
  expect(scope("Appearance")).toBe("Nyte and Nyte Code on this Mac.");
  expect(scope("Updates")).toBe("This Mac's copy of Nyte, which runs both apps and the server.");
  expect(scope("Developer")).toBe("Nyte and Nyte Code on this Mac.");
  expect(scope("Editor")).toBe("Nyte Code and the Editor tab in Nyte, on this Mac.");
  expect(scope("Chats")).toBe("Chats in Nyte on this Mac. Nyte Code doesn't show chats.");
  expect(scope("Providers")).toBe(shared);
  expect(scope("Notifications")).toBe(shared);
  expect(scope("Server")).toBe("The server on this Mac, and the devices that reach it.");
  expect(scope("Deploy")).toBe(shared);
});

test("search finds a server page by the titles of its settings", () => {
  const webSearch = settingsNavigation(pages, [])
    .flatMap((group) => group.entries)
    .find((row) => row.title === "Web Search");

  expect(webSearch?.keywords).toContain("web search provider");
});

test("a page name from a window or the address is read only when Settings can show it", () => {
  expect(readOpenSection("providers")).toBe("providers");
  expect(readOpenSection("page:Storage")).toBe("page:Storage");
  expect(readOpenSection("profile")).toBeUndefined();
  expect(readOpenSection("page:")).toBeUndefined();
  expect(readOpenSection(null)).toBeUndefined();
});

test("the window shows the page kept, waits for a server page while settings load, else the first", () => {
  const navigation = settingsNavigation(pages, []);

  expect(shownPage(navigation, "providers", true)?.title).toBe("Providers");
  expect(shownPage(navigation, "page:Storage", true)?.title).toBe("Storage");
  expect(shownPage(navigation, "page:Later", false)).toBeUndefined();
  expect(shownPage(navigation, "page:Gone", true)?.title).toBe("General");
  expect(shownPage(navigation, "profile", false)?.title).toBe("General");
  expect(shownPage(navigation, "", true)?.title).toBe("General");
});
