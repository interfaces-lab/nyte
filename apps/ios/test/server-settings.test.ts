import { describe, expect, it } from "vitest";
import type { ModelsView, SettingsSetting } from "@nyte-ai/sdk/server";
import { toModelCatalog } from "@nyte-ai/sdk/view";
import { typedFolder } from "../src/settings/folder-path.ts";
import {
  listingLabel,
  listingParams,
  modelSummary,
  providerModels,
} from "../src/settings/model-listing.ts";
import {
  fieldText,
  pageSummary,
  parseNumber,
  settingPages,
} from "../src/settings/server-settings.ts";

function setting(id: string, fields: Partial<SettingsSetting> = {}): SettingsSetting {
  return { id, title: id, type: "switch", source: "server", ...fields };
}

describe("settingPages", () => {
  const enabled = setting("notifications.enabled", { section: "Notifications", default: true });
  const settings = [
    setting("agents.keep_awake", { section: "Agents" }),
    enabled,
    setting("push.key", { section: "Push", type: "secret" }),
    setting("notifications.done", { section: "Notifications" }),
    setting("storage.days", { section: "Storage", type: "integer", min: 1, max: 3650 }),
    setting("lint.level", { type: "choice", source: "lint" }),
    setting("lint.path", { section: " ", type: "text", source: "lint" }),
  ];

  it("makes a page per section in the order first named, with Push on Notifications", () => {
    const pages = settingPages(settings);

    expect(pages.map((page) => page.title)).toEqual([
      "Agents",
      "Notifications",
      "Storage",
      "General",
    ]);
    expect(pages[1]?.groups).toEqual([
      {
        title: "Notifications",
        settings: [settings[1], settings[3]],
      },
      { title: "Push", settings: [settings[2]] },
    ]);
  });

  it("heads a page's only group by its source when an extension declares it", () => {
    const pages = settingPages(settings);

    expect(pages[0]?.groups[0]?.title).toBeUndefined();
    expect(pages[3]?.groups).toEqual([{ title: "lint", settings: [settings[5], settings[6]] }]);
  });

  it("says whether notifications are on", () => {
    const [, notifications] = settingPages(settings);

    expect(notifications === undefined ? "" : pageSummary(notifications)).toBe("On");
    expect(
      pageSummary({
        title: "Notifications",
        groups: [{ title: undefined, settings: [{ ...enabled, value: false }] }],
      }),
    ).toBe("Off");
  });
});

describe("setting fields", () => {
  const days = setting("storage.days", { type: "integer", min: 1, max: 3650, default: 30 });

  it("shows the value set, else the default", () => {
    expect(fieldText(days)).toBe("30");
    expect(fieldText({ ...days, value: 7 })).toBe("7");
    expect(fieldText(setting("name", { type: "text" }))).toBe("");
  });

  it("takes a whole number within the bounds", () => {
    expect(parseNumber(days, " 90 ")).toEqual({ kind: "valid", value: 90 });
    expect(parseNumber(days, "1.5")).toEqual({
      kind: "invalid",
      message: "Enter a whole number from 1 to 3650.",
    });
    expect(parseNumber(days, "0").kind).toBe("invalid");
    expect(parseNumber(days, "").kind).toBe("invalid");
    expect(parseNumber(setting("ratio", { type: "number" }), "0.25")).toEqual({
      kind: "valid",
      value: 0.25,
    });
  });
});

describe("typedFolder", () => {
  const known = ["/Users/ana/Developer/nyte", "/opt/tools"];

  it("keeps an absolute path without its trailing slash", () => {
    expect(typedFolder(" /opt/tools/ ", [])).toEqual({ kind: "path", path: "/opt/tools" });
    expect(typedFolder("/", [])).toEqual({ kind: "path", path: "/" });
  });

  it("reads ~ as the home the other folders are in", () => {
    expect(typedFolder("~/Developer/app", known)).toEqual({
      kind: "path",
      path: "/Users/ana/Developer/app",
    });
    expect(typedFolder("~", known)).toEqual({ kind: "path", path: "/Users/ana" });
  });

  it("refuses ~ with no home known, and a relative path", () => {
    expect(typedFolder("~/app", ["/opt/tools"]).kind).toBe("invalid");
    expect(typedFolder("Developer/app", known).kind).toBe("invalid");
    expect(typedFolder("  ", known)).toEqual({
      kind: "invalid",
      message: "Type the folder’s path.",
    });
  });
});

describe("model listing", () => {
  const view: ModelsView = {
    connected: true,
    default: {},
    providers: [
      {
        id: "anthropic",
        name: "Anthropic",
        configured: true,
        sign_in: [],
        accounts: [],
        models: [
          { id: "opus", name: "Opus", context_window: 1, max_tokens: 1 },
          { id: "sonnet", name: "Sonnet", context_window: 1, max_tokens: 1 },
          { id: "haiku", name: "Haiku", context_window: 1, max_tokens: 1 },
        ],
      },
      {
        id: "openai",
        name: "OpenAI",
        configured: false,
        sign_in: [],
        accounts: [],
        models: [{ id: "gpt", name: "GPT", context_window: 1, max_tokens: 1 }],
      },
    ],
    listings: [
      { model: { provider: "anthropic", id: "opus" }, starred: true },
      { model: { provider: "anthropic", id: "haiku" }, hidden: true },
    ],
  };
  const providers = providerModels(toModelCatalog(view));

  it("lists only the signed-in providers", () => {
    expect(providers.map((entry) => entry.provider.id)).toEqual(["anthropic"]);
  });

  it("counts the models shown and starred", () => {
    expect(modelSummary(providers[0]?.models ?? [])).toBe("2 of 3 models shown · 1 starred");
    expect(listingLabel(providers)).toBe("1 Starred");
  });

  it("asks for exactly the listing chosen", () => {
    const opus = providers[0]?.models[0];

    expect(opus === undefined ? undefined : listingParams(opus, "hidden")).toEqual({
      model: { provider: "anthropic", id: "opus" },
      hidden: true,
      starred: false,
    });
  });
});
