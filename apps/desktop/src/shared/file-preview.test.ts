import { expect, test } from "vitest";
import { mayLoad, previewFile, previewUrl } from "./file-preview.ts";

const SITE = previewUrl({ folder: "/Users/me/My Site", path: "index.html" });

const OTHER = previewUrl({ folder: "/Users/me", path: "index.html" });

test("an address leads back to its file, and links and root paths stay in its folder", () => {
  const page = previewUrl({ folder: "/Users/me/My Site", path: "docs/what's #1?.html" });

  expect(previewFile(page)).toEqual({ folder: "/Users/me/My Site", path: "docs/what's #1?.html" });
  expect(previewFile(new URL("/a.css", page).href)).toEqual({
    folder: "/Users/me/My Site",
    path: "a.css",
  });
  expect(previewFile(new URL("../../../../etc/", page).href)).toEqual({
    folder: "/Users/me/My Site",
    path: "etc/index.html",
  });
});

test.each([
  ["https://a.test/", SITE, true],
  [SITE, SITE, true],
  [SITE, "https://a.test/", false],
  [OTHER, SITE, false],
  ["file:///etc/passwd", SITE, false],
  ["nyte-file://zz/a", "nyte-file://zz/b", false],
])("%s from %s: %s", (target, from, allowed) => {
  expect(mayLoad(target, from)).toBe(allowed);
});
