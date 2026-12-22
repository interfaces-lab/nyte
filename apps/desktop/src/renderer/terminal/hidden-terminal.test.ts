import { expect, test } from "vitest";
import { testRenderer } from "../../../test/renderer.ts";

test("a terminal that slept while hidden comes back as it was and still answers its program", async () => {
  const output = await testRenderer(new URL("./hidden-terminal.browser-test.tsx", import.meta.url));

  expect(output).toEqual({
    slept: 1,
    sameScreen: true,
    answered: [true],
    newOutput: true,
  });
});
