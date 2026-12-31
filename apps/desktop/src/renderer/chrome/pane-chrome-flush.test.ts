import { expect, test } from "vitest";
import { testRenderer } from "../../../test/renderer.ts";

test("a layout leaves its cards the inset to cast their shadow into, compact panes lose the inset, radius and shadow, and a floating header takes no room until the pointer is in its band, and a pane without the focus keeps its actions, or draws them over its tabs while the pointer is in it", async () => {
  expect(
    await testRenderer(new URL("./pane-chrome-flush.browser-test.tsx", import.meta.url)),
  ).toEqual({
    comfortable: {
      radius: "10px",
      shadowShows: true,
      inset: "8px",
      shadowRoom: "8px",
      sash: "-8px 8px",
      topHeader: 34,
      floatingBodyTop: 0,
    },
    compact: {
      radius: "0px",
      shadowShows: false,
      inset: "0px",
      shadowRoom: "0px",
      sash: "-4px 8px",
      topHeader: 42,
      floatingBodyTop: 0,
    },
    hidden: { opacity: "0", pointer: "none", drags: "none", pill: true, filled: true },
    overDragRegion: { opacity: "1", pointer: "auto", drags: "drag", pill: true, filled: true },
    overTitle: "1",
    overOtherPane: "0",
    unfocused: { shown: "1", atRest: "0", inPane: "1", overDragRegion: "1", onTabs: "0" },
  });
});
