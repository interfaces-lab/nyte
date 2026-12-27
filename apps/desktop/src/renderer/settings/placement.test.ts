import type { SettingsSetting } from "@nyte-ai/sdk/server";
import { expect, test } from "vitest";
import { drawnByPage, placeSettings, settingPage } from "./placement.ts";

function setting(id: string, change: Record<string, unknown> = {}): SettingsSetting {
  return { id, title: id, type: "switch", source: "server", ...change };
}

const ids = (
  placed: ReturnType<typeof placeSettings>,
  page: Parameters<ReturnType<typeof placeSettings>["get"]>[0],
): string[][] => (placed.get(page) ?? []).map((group) => group.settings.map((each) => each.id));

test("a setting goes on the page its `page` names, whatever its section", () => {
  expect(settingPage(setting("a", { page: "models", section: "Storage" }))).toBe("models");
  expect(settingPage(setting("b", { page: "server" }))).toBe("server");
  expect(settingPage(setting("c", { page: "chats" }))).toBe("chats");
  expect(settingPage(setting("d", { page: "usage" }))).toBe("extensions");
});

test("from a server before pages, today's section titles map to the pages their settings moved to", () => {
  expect(settingPage(setting("chats.x", { section: "Chats" }))).toBe("chats");
  expect(settingPage(setting("server.x", { section: "Server" }))).toBe("server");
  expect(settingPage(setting("agents.x", { section: "Agents" }))).toBe("server");
  expect(settingPage(setting("storage.x", { section: "Storage" }))).toBe("server");
  expect(settingPage(setting("notifications.x", { section: "Notifications" }))).toBe(
    "notifications",
  );
  expect(settingPage(setting("push.apns", { section: "Push" }))).toBe("notifications");
  expect(settingPage(setting("web.x", { section: "Web Search" }))).toBe("models");
  expect(settingPage(setting("terminal.x", { section: "Terminal" }))).toBe("appearance");
});

test("a setting with no page goes on Extensions under its section, or its source with none", () => {
  const placed = placeSettings([
    setting("deploy.region", { section: "Deploy", source: "deploy" }),
    setting("deploy.token", { section: "Deploy", source: "deploy", type: "secret" }),
    setting("lint.strict", { source: "lint" }),
    setting("server.telemetry", { page: "general" }),
  ]);

  expect(
    (placed.get("extensions") ?? []).map((group) => [
      group.title,
      group.settings.map((each) => each.id),
    ]),
  ).toEqual([
    ["Deploy", ["deploy.region", "deploy.token"]],
    ["lint", ["lint.strict"]],
  ]);
  expect(ids(placed, "general")).toEqual([["server.telemetry"]]);
});

test("the settings a page draws itself, merged or replaced, never show again as rows", () => {
  const placed = placeSettings([
    setting("notifications.when", { type: "multiple", page: "notifications" }),
    setting("notifications.enabled", { section: "Notifications" }),
    setting("notifications.dock", { page: "notifications" }),
    setting("agents.sleep", { type: "choice", page: "server" }),
    setting("agents.keep_awake", { section: "Agents" }),
    setting("storage.snapshot_days", { type: "integer", page: "server" }),
    setting("web.search.provider", { type: "choice", page: "models" }),
    setting("web.search.key.exa", { type: "secret", page: "models" }),
    setting("terminal.theme", { type: "choice", section: "Terminal" }),
    setting("push.devices", { type: "multiple", page: "notifications" }),
  ]);

  expect(drawnByPage("web.search.key.parallel")).toBe(true);
  expect(ids(placed, "notifications")).toEqual([["push.devices"]]);
  expect(placed.has("server")).toBe(false);
  expect(placed.has("models")).toBe(false);
  expect(placed.has("appearance")).toBe(false);
});

test("a page groups its rows by the source that declares them, in the order sent", () => {
  const placed = placeSettings([
    setting("a", { page: "server" }),
    setting("b", { page: "server", source: "web" }),
    setting("c", { page: "server" }),
    setting("d", { page: "server", type: "map" }),
  ]);

  expect(ids(placed, "server")).toEqual([["a", "c"], ["b"]]);
});
