import { expect, it } from "vitest";
import { stayingPhotos } from "../src/composer/attachment-selection.ts";

it("leaves a removed photo out of the message while its thumbnail folds away", () => {
  const photos = [{ id: "a" }, { id: "b" }];

  expect(stayingPhotos(photos, new Set(["a"]))).toEqual([{ id: "b" }]);
  expect(stayingPhotos(photos, new Set())).toEqual(photos);
});
