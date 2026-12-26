import { expect, test } from "vitest";
import { testRenderer } from "../../../test/renderer.ts";

test("a link's underline goes with the link after the screen scrolled under it", async () => {
  expect(
    await testRenderer(new URL("./terminal-renderer.browser-test.tsx", import.meta.url)),
  ).toEqual({ underlined: true, clean: true });
});
