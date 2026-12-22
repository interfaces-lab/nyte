import { expect, test } from "vitest";
import { testRenderer } from "../../../test/renderer.ts";

test("a reload takes up the window's terminals on the same shells, and only a close stops them", async () => {
  const result = await testRenderer(new URL("./terminal-reload.browser-test.tsx", import.meta.url));

  expect(result).toMatchObject({
    sameShells: true,
    stoppedOnReload: [],
    stoppedEvery: true,
    tabs: ["Terminal 1", "Terminal 2"],
  });
});
