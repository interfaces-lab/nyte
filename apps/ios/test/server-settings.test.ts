import { expect, it } from "vitest";
import type { SettingsSetting } from "@nyte-ai/sdk/server";
import { pageSummary, settingPages } from "../src/settings/server-settings.ts";

const when: SettingsSetting = {
  id: "notifications.when",
  title: "Notify me when a chat",
  section: "Notifications",
  source: "server",
  type: "multiple",
  default: ["waiting", "failed"],
};

it("lists when to notify, and says Off once nothing is chosen", () => {
  const summary = (setting: SettingsSetting) => settingPages([setting]).map(pageSummary);

  expect(summary(when)).toEqual(["On"]);
  expect(summary({ ...when, value: [] })).toEqual(["Off"]);
});
