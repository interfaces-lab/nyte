import { expect, test } from "vitest";
import { testRenderer } from "../../../test/renderer.ts";

test(
  "the editor card's edge, and the tabs and terminal in it, travel with the sidebar as it hides and shows",
  { timeout: 180_000 },
  async () => {
    const output = await testRenderer(
      new URL("./sidebar-motion.browser-test.tsx", import.meta.url),
      "no-preference",
    );

    expect(output.startsWith("{"), output).toBe(true);

    const { hide, show } = JSON.parse(output);

    expect(hide.to).toBeLessThan(hide.from);
    expect(show.to).toBe(hide.from);
    expect([hide.frames, show.frames].every((frames) => frames > 3)).toBe(true);
    expect([hide.explorer, show.explorer]).toEqual(["hidden", "visible"]);
  },
);
