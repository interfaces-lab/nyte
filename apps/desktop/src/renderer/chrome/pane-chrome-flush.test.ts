import { expect, test } from "vitest";
import { testRenderer } from "../../../test/renderer.ts";

test("compact panes lose the inset, radius and shadow, and a floating header takes no room until the pointer is in its band", async () => {
  expect(
    await testRenderer(new URL("./pane-chrome-flush.browser-test.tsx", import.meta.url)),
  ).toEqual({
    comfortable: {
      radius: "10px",
      shadowShows: true,
      inset: "8px",
      sash: "-8px 8px",
      topHeader: 34,
      floatingBodyTop: 0,
    },
    compact: {
      radius: "0px",
      shadowShows: false,
      inset: "0px",
      sash: "-4px 8px",
      topHeader: 42,
      floatingBodyTop: 0,
    },
    hidden: { opacity: "0", pointer: "none", drags: "none", pill: true, filled: true },
    shown: { opacity: "1", pointer: "auto", drags: "drag", pill: true, filled: true },
  });
});
