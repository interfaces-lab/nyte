import type { SettingsSetting } from "@nyte-ai/sdk/server";
import { expect, test } from "vitest";
import { placeSettings } from "./placement.ts";
import { settingsNavigation } from "./sections.ts";

function setting(id: string, change: Partial<SettingsSetting> = {}): SettingsSetting {
  return { id, title: id, type: "switch", source: "server", ...change };
}

const pages = placeSettings([
  setting("deploy.region", { section: "Deploy", source: "deploy", title: "Region" }),
  setting("web.search", { section: "Web Search", source: "web", title: "Web search provider" }),
  setting("storage.snapshot_days", { section: "Storage", type: "integer" }),
]).custom;

test("a server page shows the icon its declarer gave its section, and a gear without one", () => {
  const rows = settingsNavigation(pages, [{ title: "Web Search", icon: "globe" }]).flat();

  expect(rows.find((row) => row.title === "Web Search")?.icon).toBe("globe");
  expect(rows.find((row) => row.title === "Storage")?.icon).toBe("settings");
});

test("the server's pages join the app's groups, and a page the app doesn't place comes last", () => {
  const groups = settingsNavigation(pages, []).map((group) => group.map((row) => row.title));

  expect(groups).toEqual([
    ["Appearance", "Themes"],
    ["Agents", "Providers", "Secrets", "Web Search"],
    ["Remote Access"],
    ["Usage", "Storage"],
    ["Deploy"],
  ]);
});

test("search finds a server page by the titles of its settings", () => {
  const webSearch = settingsNavigation(pages, [])
    .flat()
    .find((row) => row.title === "Web Search");

  expect(webSearch?.keywords).toContain("web search provider");
});
