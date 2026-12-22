import type { ModelsProvider } from "../../src/server/client.ts";
import { expect, test } from "vitest";
import { planLimits } from "../../src/view/plan-limits.ts";
import { formatResetsIn } from "../../src/view/resets.ts";

const NOW = Date.UTC(2026, 11, 12, 12, 0, 0);

const antigravity: ModelsProvider = {
  id: "antigravity",
  name: "Antigravity",
  kind: "acp",
  configured: true,
  sign_in: [{ method: "oauth", name: "Google account", subscription: true }],
  accounts: [{ id: "google", label: "Google account", method: "oauth", active: true }],
  limits: {
    windows: [
      {
        id: "gemini-weekly",
        label: "Gemini Models · Weekly",
        used_percent: 33.4,
        resets_at: NOW + 2 * 86_400_000 + 3 * 3_600_000,
        window_minutes: 10_080,
      },
      {
        id: "3p-5h",
        label: "Claude and GPT models · 5-hour",
        used_percent: 0,
        window_minutes: 300,
      },
    ],
    observed_at: NOW,
  },
  models: [],
};

test("a provider's limits become meters, named for the active account when no plan is given", () => {
  const account = planLimits(antigravity, NOW);

  expect(account?.name).toBe("Antigravity");
  expect(account?.account).toBe("Google account");
  expect(account?.message).toBeUndefined();
  expect(account?.meters.map(({ key, used, resetsIn }) => ({ key, used, resetsIn }))).toEqual([
    { key: "gemini-weekly", used: 33, resetsIn: "2d 3h" },
    { key: "3p-5h", used: 0, resetsIn: "" },
  ]);
  expect(account?.meters[1]?.resetsAt).toBe("Reset time unknown");
});

test("the plan names the card when the provider reports one", () => {
  const limits = { ...antigravity.limits!, plan: "Pro" };

  expect(planLimits({ ...antigravity, limits }, NOW)?.account).toBe("Pro");
});

test("a provider that reported no limits gets no card", () => {
  expect(planLimits({ ...antigravity, limits: undefined }, NOW)).toBeNull();
  expect(
    planLimits({ ...antigravity, limits: { windows: [], observed_at: NOW } }, NOW)?.message,
  ).toBe("No limits reported.");
});

test("resets read in the largest two units", () => {
  expect(formatResetsIn(NOW - 1, NOW)).toBe("now");
  expect(formatResetsIn(NOW + 30_000, NOW)).toBe("less than a minute");
  expect(formatResetsIn(NOW + 90 * 60_000, NOW)).toBe("1h 30m");
  expect(formatResetsIn(NOW + 3 * 86_400_000, NOW)).toBe("3d");
});
