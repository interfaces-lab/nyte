import { expect, test } from "vitest";
import { quotaResetsAt } from "../../src/api/resets.ts";

test("a refusal's reset time is read from where each provider says it", () => {
  const now = Date.UTC(2031, 0, 1);

  expect(
    quotaResetsAt(
      new Headers(),
      JSON.stringify({ error: { type: "usage_limit_reached", resets_at: 1_925_000_000 } }),
      now,
    ),
  ).toBe(1_925_000_000_000);
  expect(
    quotaResetsAt(new Headers(), JSON.stringify({ error: { resets_in_seconds: 90 } }), now),
  ).toBe(now + 90_000);
  expect(
    quotaResetsAt(new Headers({ "anthropic-ratelimit-unified-reset": "1925000000" }), "", now),
  ).toBe(1_925_000_000_000);
  expect(quotaResetsAt(new Headers(), "Too many requests", now)).toBeUndefined();
  expect(quotaResetsAt(new Headers(), JSON.stringify({ error: "refused" }), now)).toBeUndefined();
});
