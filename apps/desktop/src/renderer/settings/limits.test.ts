import { describe, expect, test } from "vitest";
import { testRenderer } from "../../../test/renderer.ts";

interface Edge {
  readonly left: number;
  readonly right: number;
}

interface Table {
  readonly groups: readonly string[];
  readonly bars: readonly Edge[];
  readonly used: readonly Edge[];
  readonly resets: readonly Edge[];
  readonly heights: readonly number[];
  readonly heads: readonly number[];
}

describe("PlanLimits", () => {
  test("a plan read by two providers is one group, and every row lines up on one line at any width", async () => {
    const { wide, narrow } = await testRenderer<Record<"wide" | "narrow", Table>>(
      new URL("./limits.browser-test.tsx", import.meta.url),
    );

    for (const table of [wide, narrow]) {
      expect(table.groups).toEqual(["Claude Code, Anthropic max limits", "Codex prolite limits"]);
      expect(
        new Set(table.bars.map((bar) => `${String(bar.left)} ${String(bar.right)}`)).size,
      ).toBe(1);
      expect(new Set(table.used.map((used) => used.right)).size).toBe(1);
      expect(new Set(table.resets.map((reset) => reset.right)).size).toBe(1);
      expect(Math.max(...table.heights)).toBe(Math.min(...table.heights));
      expect(Math.max(...table.heads)).toBe(Math.min(...table.heads));
    }
  });
});
