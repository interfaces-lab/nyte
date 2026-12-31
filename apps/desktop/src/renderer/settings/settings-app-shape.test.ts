import { expect, test } from "vitest";
import type { ControlLook } from "../../../test/control-shape.ts";
import { testRenderer } from "../../../test/renderer.ts";

interface Shapes {
  readonly pages: Readonly<Record<string, readonly ControlLook[]>>;
  readonly dialog: readonly ControlLook[];
}

test("every control on every Settings page is a pill, and a dialog opened from Settings keeps its corners at the default size", async () => {
  const { pages, dialog } = await testRenderer<Shapes>(
    new URL("./settings-app-shape.browser-test.tsx", import.meta.url),
  );

  for (const page of ["General", "Appearance", "Editor", "Models", "Usage"]) {
    expect(pages[page]?.length, page).toBeGreaterThan(2);
  }
  expect(
    Object.entries(pages).flatMap(([page, looks]) =>
      looks.filter(({ round }) => !round).map(({ name }) => `${page}: ${name}`),
    ),
  ).toEqual([]);

  expect(dialog.filter(({ round }) => round)).toEqual([]);
  expect(dialog.find(({ name }) => name === "Remove PARALLEL_API_KEY")?.height).toBe(28);
});
