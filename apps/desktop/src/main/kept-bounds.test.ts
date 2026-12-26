import { join } from "node:path";
import { expect, test } from "vitest";
import { temporaryFolder } from "../../test/temporary-folder.ts";
import type { Rect } from "./code-window-layout.ts";
import { boundsKeeper } from "./kept-bounds.ts";

test("a window opens where the last one closed", () => {
  const keeper = boundsKeeper(join(temporaryFolder("nyte-bounds-"), "main-window.json"), {
    workAreas: () => [{ x: 0, y: 0, width: 1728, height: 1080 }],
    least: { width: 500, height: 520 },
  });
  const close = (bounds: Rect): void => {
    keeper.follow({
      getNormalBounds: () => bounds,
      on: (_event, listener) => listener(),
    });
  };

  expect(keeper.bounds()).toBeUndefined();
  close({ x: 200, y: 100, width: 900, height: 700 });
  expect(keeper.bounds()).toEqual({ x: 200, y: 100, width: 900, height: 700 });

  close({ x: 200, y: 100, width: 300, height: 200 });
  expect(keeper.bounds()).toEqual({ x: 200, y: 100, width: 900, height: 700 });
});
