import type { SettingsSetting } from "@nyte-ai/sdk/server";
import { expect, test } from "vitest";
import { placeSettings } from "./placement.ts";
import { readOpenSection, sectionPage, settingsNavigation, shownPage } from "./sections.ts";

function setting(id: string, change: Record<string, unknown> = {}): SettingsSetting {
  return { id, title: id, type: "switch", source: "server", ...change };
}

const titles = (navigation: ReturnType<typeof settingsNavigation>): string[][] =>
  navigation.map((group) => group.entries.map((entry) => entry.title));

test("the sidebar has the server, then General · Appearance · Editor | Models · Notifications | Usage", () => {
  expect(titles(settingsNavigation(placeSettings([])))).toEqual([
    ["Nyte Server"],
    ["General", "Appearance", "Editor"],
    ["Models", "Notifications"],
    ["Usage"],
  ]);
});

test("Extensions shows only once an extension declares a setting", () => {
  const navigation = settingsNavigation(
    placeSettings([setting("deploy.region", { section: "Deploy", title: "Region" })]),
  );

  expect(titles(navigation).at(-1)).toEqual(["Extensions"]);
  expect(navigation.at(-1)?.entries[0]?.keywords).toEqual(
    expect.arrayContaining(["deploy", "region"]),
  );
});

test("search finds every setting by its old page's name and by the titles the server gives", () => {
  const entries = settingsNavigation(
    placeSettings([
      setting("web.search.x", { section: "Web Search", title: "Web search timeout" }),
    ]),
  ).flatMap((group) => group.entries);
  const keywords = (title: string): readonly string[] =>
    entries.find((entry) => entry.title === title)?.keywords ?? [];

  expect(keywords("Models")).toEqual(
    expect.arrayContaining(["providers", "secrets", "agents", "web search", "web search timeout"]),
  );
  expect(keywords("Appearance")).toEqual(expect.arrayContaining(["themes", "chats", "terminal"]));
  expect(keywords("General")).toEqual(expect.arrayContaining(["developer", "update", "nightly"]));
  expect(keywords("Nyte Server")).toEqual(expect.arrayContaining(["storage", "agents"]));
  expect(keywords("Notifications")).toEqual(expect.arrayContaining(["push"]));
});

test("a page an earlier Settings had opens the page its settings moved to", () => {
  expect(readOpenSection("providers")).toBe("providers");
  expect(readOpenSection("page:Storage")).toBe("page:Storage");
  expect(readOpenSection("profile")).toBeUndefined();
  expect(readOpenSection("page:")).toBeUndefined();
  expect(readOpenSection(null)).toBeUndefined();
  expect(sectionPage("providers")).toBe("models");
  expect(sectionPage("themes")).toBe("appearance");
  expect(sectionPage("developer")).toBe("general");
  expect(sectionPage("updates")).toBe("general");
  expect(sectionPage("page:Storage")).toBe("server");
  expect(sectionPage("page:Push")).toBe("notifications");
  expect(sectionPage("page:Deploy")).toBe("extensions");
});

test("the window shows the page kept, waits for Extensions while settings load, else General", () => {
  const navigation = settingsNavigation(placeSettings([]));

  expect(shownPage(navigation, "providers", true)?.title).toBe("Models");
  expect(shownPage(navigation, "page:Storage", true)?.title).toBe("Nyte Server");
  expect(shownPage(navigation, "page:Later", false)).toBeUndefined();
  expect(shownPage(navigation, "page:Gone", true)?.title).toBe("General");
  expect(shownPage(navigation, "profile", false)?.title).toBe("General");
  expect(shownPage(navigation, "", true)?.title).toBe("General");
});
