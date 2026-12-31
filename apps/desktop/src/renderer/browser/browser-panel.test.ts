import { expect, test } from "vitest";
import { testRenderer } from "../../../test/renderer.ts";

test("a Browser tab is shared, shown at a phone's size, commented on without losing the words, and a previewed file opens outside", async () => {
  const output = await testRenderer(new URL("./browser-panel.browser-test.tsx", import.meta.url));

  const source = { kind: "browser", url: "https://a.test/" };

  expect(output).toEqual({
    shared: true,
    asked: {
      share: [true],
      emulate: [
        { device: { width: 390, height: 844, mobile: true }, scheme: null },
        { device: null, scheme: null },
      ],
    },
    ratio: true,
    inWindow: true,
    kept: "Make it blue",
    underPick: true,
    added: [
      { kind: "excerpt", source: { ...source, selector: "#plain" }, text: "#plain" },
      {
        kind: "excerpt",
        source: { ...source, selector: "#go", comment: "Make it blue" },
        text: "#go",
      },
    ],
    said: "Phone 390 × 844",
    opensPreview: true,
  });
});
