import { expect, test } from "vitest";
import { testRenderer } from "../../../test/renderer.ts";

test(
  "a select's scroll arrows span the top and bottom of its popup, inside the hairline",
  { timeout: 180_000 },
  async () => {
    const output = await testRenderer(new URL("./select-arrows.browser-test.tsx", import.meta.url));

    expect(output.startsWith("{"), output).toBe(true);

    const top = { top: true, right: true, bottom: false, left: true };
    const bottom = { top: false, right: true, bottom: true, left: true };

    expect(JSON.parse(output)).toEqual({
      atStart: { up: null, down: bottom },
      between: { up: top, down: bottom },
      atEnd: { up: top, down: null },
    });
  },
);
