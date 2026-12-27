import { expect, test } from "vitest";
import { testRenderer } from "../../../test/renderer.ts";

test("the workbench card is the page color its tabs paint, so the header matches them", async () => {
  const { panel, page } = await testRenderer<{ panel: string; page: string }>(
    new URL("./workbench-panel.browser-test.tsx", import.meta.url),
  );

  expect(panel).toBe(page);
});
