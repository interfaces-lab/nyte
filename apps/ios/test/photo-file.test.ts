import { expect, it } from "vitest";
import { canReadPhotoText } from "../src/media/photo-file.ts";

it("offers Live Text only for local files on devices supporting on-device analysis", () => {
  expect(canReadPhotoText("file:///tmp/a.png", true)).toBe(true);
  expect(canReadPhotoText("file:///tmp/a.png", false)).toBe(false);
  expect(canReadPhotoText("https://example.com/image.jpg", true)).toBe(false);
  expect(canReadPhotoText("data:image/png;base64,AA==", true)).toBe(false);
  expect(canReadPhotoText(undefined, true)).toBe(false);
});
