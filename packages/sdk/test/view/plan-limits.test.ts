import type { ModelsProvider } from "../../src/server/client.ts";
import { describe, expect, test } from "vitest";
import { planAccounts } from "../../src/view/plan-limits.ts";
import { formatResetsIn } from "../../src/view/resets.ts";

const NOW = Date.UTC(2026, 11, 12, 12, 0, 0);

const HOUR = 3_600_000;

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
        resets_at: NOW + 2 * 24 * HOUR + 3 * HOUR,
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

function claude(
  id: string,
  name: string,
  weeklyReset: number,
  observedAt: number,
  used: number,
): ModelsProvider {
  return {
    id,
    name,
    configured: true,
    sign_in: [],
    accounts: [{ id: "oauth", label: "Claude Pro or Max", method: "oauth", active: true }],
    limits: {
      windows: [
        {
          id: "seven_day",
          label: "Weekly",
          used_percent: used,
          resets_at: weeklyReset,
          window_minutes: 10_080,
        },
      ],
      observed_at: observedAt,
    },
    models: [],
  };
}

describe("planAccounts", () => {
  test("a provider's limits become meters, named for the active account when no plan is given", () => {
    const [account] = planAccounts([antigravity], NOW);

    expect(account?.name).toBe("Antigravity");
    expect(account?.account).toBe("Google account");
    expect(account?.message).toBeUndefined();
    expect(
      account?.meters.map(({ key, used, elapsed, resetsIn }) => ({ key, used, elapsed, resetsIn })),
    ).toEqual([
      { key: "gemini-weekly", used: 33, elapsed: (1 - 51 / 168) * 100, resetsIn: "2d 3h" },
      { key: "3p-5h", used: 0, elapsed: undefined, resetsIn: "" },
    ]);
    expect(account?.meters[1]?.resetsAt).toBe("Reset time unknown");
  });

  test("the plan names the account when the provider reports one", () => {
    const limits = { ...antigravity.limits!, plan: "Pro" };

    expect(planAccounts([{ ...antigravity, limits }], NOW)[0]?.account).toBe("Pro");
  });

  test("a provider that reported no limits has no entry", () => {
    expect(planAccounts([{ ...antigravity, limits: undefined }], NOW)).toEqual([]);
    expect(
      planAccounts([{ ...antigravity, limits: { windows: [], observed_at: NOW } }], NOW)[0]
        ?.message,
    ).toBe("No limits reported.");
  });

  test("providers whose windows reset together read one plan, and the newest reading wins", () => {
    const reset = NOW + 3 * 24 * HOUR;
    const code = claude("claude-code", "Claude Code", reset, NOW - HOUR, 70);
    const api = claude("anthropic", "Anthropic", reset + 30_000, NOW, 77);
    const accounts = planAccounts([code, { ...api, limits: { ...api.limits!, plan: "max" } }], NOW);

    expect(accounts).toHaveLength(1);
    expect(accounts[0]?.name).toBe("Claude Code, Anthropic");
    expect(accounts[0]?.provider).toBe("claude-code");
    expect(accounts[0]?.account).toBe("max");
    expect(accounts[0]?.readAt).toBe(NOW);
    expect(accounts[0]?.meters.map((meter) => meter.used)).toEqual([77]);
  });

  test("a plan read by two providers of one name is named once", () => {
    const reset = NOW + 3 * 24 * HOUR;
    const accounts = planAccounts(
      [claude("codex-cli", "Codex", reset, NOW, 1), claude("openai-codex", "Codex", reset, NOW, 1)],
      NOW,
    );

    expect(accounts.map((account) => account.name)).toEqual(["Codex"]);
  });

  test("providers whose windows reset at different times are separate plans", () => {
    const code = claude("claude-code", "Claude Code", NOW + 3 * 24 * HOUR, NOW, 70);
    const api = claude("anthropic", "Anthropic", NOW + 5 * 24 * HOUR, NOW, 10);

    expect(planAccounts([code, api], NOW).map((account) => account.name)).toEqual([
      "Claude Code",
      "Anthropic",
    ]);
  });
});

test("resets read in the largest two units", () => {
  expect(formatResetsIn(NOW - 1, NOW)).toBe("now");
  expect(formatResetsIn(NOW + 30_000, NOW)).toBe("less than a minute");
  expect(formatResetsIn(NOW + 90 * 60_000, NOW)).toBe("1h 30m");
  expect(formatResetsIn(NOW + 3 * 86_400_000, NOW)).toBe("3d");
});
