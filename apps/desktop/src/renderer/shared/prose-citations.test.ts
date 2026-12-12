import { Type } from "typebox";
import { Value } from "typebox/value";
import { expect, test } from "vitest";
import { testRenderer } from "../../test/renderer.ts";

const Report = Type.Object({
  cited: Type.Array(Type.String()),
  icons: Type.Number(),
  lostCitation: Type.Number(),
  lostIcon: Type.Number(),
  refaded: Type.Array(Type.String()),
  recited: Type.Array(Type.String()),
});

test(
  "a cited path keeps its look while the rest of its paragraph streams",
  { timeout: 60_000 },
  async () => {
    const output = await testRenderer(
      new URL("./prose-citations.browser-test.tsx", import.meta.url),
      `window.nyte = { clientSurface: "desktop", host: { setThemePreference() {} } };`,
      { motion: "no-preference" },
    );

    expect(output.startsWith("{"), output).toBe(true);

    expect(Value.Parse(Report, JSON.parse(output))).toEqual({
      cited: ["file:src/app.ts", "folder:src/"],
      icons: 2,
      lostCitation: 0,
      lostIcon: 0,
      refaded: [],
      recited: ["file:src/app.ts"],
    });
  },
);
