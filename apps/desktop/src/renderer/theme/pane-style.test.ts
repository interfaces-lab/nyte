import { describe, expect, test } from "vitest";
import { testRenderer } from "../../../test/renderer.ts";

const fixture = new URL("./pane-style.browser-test.tsx", import.meta.url);

const comfortable = { flush: 0, gap: 8, radius: "10px", moving: false };

const compact = { flush: 1, gap: 0, radius: "0px", moving: false };

describe("pane style", () => {
  test("panes move from comfortable to compact over the resize motion: the inset, radius and gap pass through every value between", async () => {
    expect(await testRenderer(fixture, "no-preference")).toEqual({
      comfortable,
      between: { moving: true, flush: true, gap: true, paneMoves: true },
      compact,
    });
  });

  test("with Reduce Motion the panes take the new style at once", async () => {
    expect(await testRenderer(fixture, "reduce")).toEqual({
      comfortable,
      between: { moving: false, flush: false, gap: false, paneMoves: false },
      compact,
    });
  });
});
