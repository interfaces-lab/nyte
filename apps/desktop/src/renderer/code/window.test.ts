import { expect, test } from "vitest";
import { testRenderer } from "../../../test/renderer.ts";

interface Seen {
  readonly grew: number;
  readonly cut: number;
  readonly menu: readonly string[];
  readonly share: number;
  readonly place: boolean;
  readonly wide: number;
  readonly kept: number;
  readonly dock: number;
}

test("a Code window keeps the focus, its tabs and its widths where they belong", async () => {
  const seen = await testRenderer<Seen>(new URL("./window.browser-test.tsx", import.meta.url));

  expect(seen.grew).toBe(0);
  expect(seen.cut).toBeLessThanOrEqual(0);
  expect(seen.menu.join(", ")).toContain("Close Others, Close to the Right, Close All");
  expect(seen.share).toBeGreaterThan(0.9);
  expect(seen.place).toBe(false);
  expect(seen.kept).toBe(seen.wide);
  expect(seen.dock).toBe(320);
});
