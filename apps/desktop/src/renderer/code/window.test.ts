import { expect, test } from "vitest";
import { testRenderer } from "../../../test/renderer.ts";

interface Seen {
  readonly grew: number;
  readonly cut: number;
  readonly menu: readonly string[];
  readonly share: number;
  readonly place: boolean;
  readonly wide: number;
  readonly kept: number;
  readonly dock: number;
}

test("a Code window keeps the focus, its tabs and its widths where they belong", async () => {
  const seen = await testRenderer<Seen>(new URL("./window.browser-test.tsx", import.meta.url));

  expect({
    tabGrew: seen.grew,
    closeButtonCut: seen.cut >= 1,
    closesOthers: seen.menu.join(", ").includes("Close Others, Close to the Right, Close All"),
    tabsHaveTheRow: seen.share > 0.9,
    caretPlaceInDocument: seen.place,
    sidebarKept: seen.kept === seen.wide,
    dock: seen.dock,
  }).toEqual({
    tabGrew: 0,
    closeButtonCut: false,
    closesOthers: true,
    tabsHaveTheRow: true,
    caretPlaceInDocument: false,
    sidebarKept: true,
    dock: 320,
  });
});
