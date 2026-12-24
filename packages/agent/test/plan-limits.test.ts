import { expect, test } from "vitest";
import { readLimits } from "../src/harness/claude-usage.ts";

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
