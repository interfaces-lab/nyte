import { expect, test } from "vitest";
import type { ControlLook } from "../../../test/control-shape.ts";
import { testRenderer } from "../../../test/renderer.ts";

test("every control in the composer is a pill", async () => {
  const controls = await testRenderer<readonly ControlLook[]>(
    new URL("./composer-shape.browser-test.tsx", import.meta.url),
  );

  expect(controls.map(({ name }) => name)).toEqual(
    expect.arrayContaining(["Remove notes.md", "Add to Message", "Stop Response"]),
  );
  expect(controls.filter(({ round }) => !round)).toEqual([]);
});
