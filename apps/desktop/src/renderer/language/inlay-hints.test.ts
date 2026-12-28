import { expect, test } from "vitest";
import { testRenderer } from "../../../test/renderer.ts";

test("the editor draws the server's inlay hints once it answers, outside the text, asks again when the server says, moves them with an edit, and takes them out when the setting is off", async () => {
  const output = await testRenderer(new URL("./inlay-hints.browser-test.tsx", import.meta.url));
  const long = ": Promise<{ totals: Map<string,number>; largest: Entry[] }>";

  expect(output).toEqual({
    unanswered: 0,
    answered: [
      `function pick(a: number, b: string)‹${long.slice(0, 42)}…› { return a; }`,
      'const total‹: number› = pick(‹a:›1, ‹b:›"x");',
    ],
    sameHeight: true,
    text: 'const total = pick(1, "x");',
    title: long,
    refreshed: 'const total‹: number› = pick(‹first:›1, ‹second:›"x");',
    beforeHint: true,
    afterHint: true,
    clicked: "Ln 2, Col 23",
    moved: 'xconst total‹: number› = pick(‹first:›1, ‹second:›"x");',
    off: 'xconst total = pick(1, "x");',
  });
});
