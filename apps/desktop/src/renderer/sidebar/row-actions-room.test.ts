import { expect, test } from "vitest";
import { testRenderer } from "../../../test/renderer.ts";

test("a long title or its detail truncates before the row's revealed actions, which take the age's place", async () => {
  const overlaps = await testRenderer<Record<string, number>>(
    new URL("./row-actions-room.browser-test.tsx", import.meta.url),
  );

  expect(Object.keys(overlaps).toSorted()).toEqual(["c_failed", "c_plain", "d_long"]);
  expect(Object.values(overlaps).every((overlap) => overlap <= 0)).toBe(true);
});
