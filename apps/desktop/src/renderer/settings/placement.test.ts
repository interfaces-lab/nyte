import type { SettingsSetting } from "@nyte-ai/sdk/server";
import { expect, test } from "vitest";
import { placeSettings, UNSECTIONED_PAGE } from "./placement.ts";

function setting(id: string, change: Partial<SettingsSetting> = {}): SettingsSetting {
  return { id, title: id, type: "switch", source: "server", ...change };
}

test("each section the server names becomes a page, in the order first named", () => {
  const placed = placeSettings([
    setting("web.search", { section: "Web Search" }),
    setting("storage.snapshot_days", { section: "Storage", type: "integer" }),
    setting("notifications.enabled", { section: "Notifications" }),
    setting("notifications.done", { section: "Notifications" }),
  ]);

  expect([...placed.custom.keys()]).toEqual(["Web Search", "Storage", "Notifications"]);
  expect(placed.custom.get("Notifications")?.[0]?.settings.map((entry) => entry.id)).toEqual([
    "notifications.enabled",
    "notifications.done",
  ]);
  expect(placed.preset.size).toBe(0);
});

test("a page groups its settings by the source that declares them", () => {
  const placed = placeSettings([
    setting("a", { section: "Storage" }),
    setting("b", { section: "Storage", source: "web" }),
    setting("c", { section: "Storage" }),
  ]);

  expect(
    placed.custom.get("Storage")?.map((group) => [group.owner, group.settings.map((s) => s.id)]),
  ).toEqual([
    ["server", ["a", "c"]],
    ["web", ["b"]],
  ]);
});

test("a setting with no section shows on the app's General page, and one naming an app page or its title shows there", () => {
  const placed = placeSettings([
    setting("loose"),
    setting("blank", { section: "  " }),
    setting("key", { section: "providers", type: "secret" }),
    setting("agents.pause_on_sleep", { section: "Agents" }),
    setting("named", { section: "General" }),
  ]);

  expect(UNSECTIONED_PAGE).toBe("general");
  expect(placed.preset.get("general")?.[0]?.settings.map((s) => s.id)).toEqual([
    "loose",
    "blank",
    "named",
  ]);
  expect(placed.custom.has("General")).toBe(false);
  expect(placed.preset.get("providers")?.[0]?.settings.map((s) => s.id)).toEqual(["key"]);
  expect(placed.preset.get("agents")?.[0]?.settings.map((s) => s.id)).toEqual([
    "agents.pause_on_sleep",
  ]);
  expect(placed.custom.has("Agents")).toBe(false);
});
