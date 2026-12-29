import { expect, test } from "vitest";
import { testRenderer } from "../../../test/renderer.ts";

test("the workbench card matches the page and inactive panes leave layout until restored", async () => {
  const { panel, page, hiddenTab, coveredChat, restored } = await testRenderer<{
    panel: string;
    page: string;
    hiddenTab: number;
    coveredChat: number;
    restored: boolean;
  }>(new URL("./workbench-panel.browser-test.tsx", import.meta.url));

  expect(panel).toBe(page);
  expect({ hiddenTab, coveredChat, restored }).toEqual({
    hiddenTab: 0,
    coveredChat: 0,
    restored: true,
  });
});
