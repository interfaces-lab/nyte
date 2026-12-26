import { expect, test } from "vitest";
import { testRenderer } from "../../../test/renderer.ts";

test("text, headings, lists and quotes share one measure, and code and tables fill the column", async () => {
  const [text, ...rest] = await testRenderer<number[]>(
    new URL("./prose-type.browser-test.tsx", import.meta.url),
  );

  expect(text).toBeLessThan(688);
  expect(rest).toEqual([text, text, text, 688, 688]);
});
