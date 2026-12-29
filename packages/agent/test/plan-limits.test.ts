import { expect, test } from "vitest";
import { readLimits } from "../src/harness/claude-usage.ts";
import { readAntigravityLimits, readGrokBuildLimits } from "../src/plan-limits.ts";

const resets_at = "2030-01-01T00:00:00Z";

test("Claude's weekly limits per model come from either list, each once", async () => {
  const limits = await readLimits({
    usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET: async () => ({
      subscription_type: "max",
      rate_limits: {
        seven_day_sonnet: { utilization: 5, resets_at },
        limits: [
          {
            kind: "weekly_scoped",
            percent: 40,
            resets_at,
            scope: { model: { display_name: "Fable" } },
          },
        ],
        model_scoped: [
          { display_name: "Sonnet", utilization: 5, resets_at },
          { display_name: "Fable", utilization: 40, resets_at },
          { display_name: "Saga", utilization: 60, resets_at },
          { display_name: "Unknown", utilization: null, resets_at: null },
        ],
      },
    }),
  });

  expect(limits?.windows.map(({ id, label, used_percent }) => [id, label, used_percent])).toEqual([
    ["seven_day_sonnet", "Sonnet weekly", 5],
    ["seven_day_Fable", "Fable weekly", 40],
    ["seven_day_Saga", "Saga weekly", 60],
  ]);
  expect(limits?.windows.at(-1)).toMatchObject({
    resets_at: Date.parse(resets_at),
    window_minutes: 7 * 24 * 60,
  });
});

test("Antigravity's limits are listed per group of models, the shorter window first", () => {
  const groups = [
    {
      name: "Gemini Models",
      buckets: [
        { id: "gemini-weekly", window: "weekly", remaining_fraction: 0.25, reset_time: resets_at },
        { id: "gemini-5h", window: "5h", remaining_fraction: 0, reset_time: resets_at },
      ],
    },
    {
      name: "Claude and GPT models",
      buckets: [
        { id: "3p-5h", window: "5h", remaining_fraction: 1, reset_time: "1970-01-01T00:00:00Z" },
      ],
    },
  ];
  const reset = Date.parse(resets_at);

  expect(
    readAntigravityLimits({ command: { data: { groups } } }).windows.map((window) => [
      window.id,
      window.label,
      window.used_percent,
      window.resets_at,
    ]),
  ).toEqual([
    ["gemini-5h", "Gemini 5-hour", 100, reset],
    ["gemini-weekly", "Gemini weekly", 75, reset],
    ["3p-5h", "Claude and GPT 5-hour", 0, undefined],
  ]);
});

test("Grok Build's limits are the billing cycle's shares, held between 0 and 100", () => {
  expect(
    readGrokBuildLimits({
      billingCycleStart: 1_790_000_000_000,
      billingCycleEnd: "1792592000000",
      planUsage: { totalPercentUsed: 72.4, autoPercentUsed: 69.5, apiPercentUsed: 104 },
    })?.windows,
  ).toEqual([
    {
      id: "overall",
      label: "Overall",
      used_percent: 72.4,
      resets_at: 1_792_592_000_000,
      window_minutes: 43_200,
    },
    {
      id: "cursor_models",
      label: "Cursor models",
      used_percent: 69.5,
      resets_at: 1_792_592_000_000,
      window_minutes: 43_200,
    },
    {
      id: "other_models",
      label: "Other models",
      used_percent: 100,
      resets_at: 1_792_592_000_000,
      window_minutes: 43_200,
    },
  ]);
  expect(readGrokBuildLimits({ planUsage: {} })).toBeUndefined();
});
