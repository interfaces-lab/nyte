import { expect, test } from "vitest";
import { readLocalFonts } from "./fonts.ts";

test("macOS families are sorted and deduplicated, without hidden or unusable names", async () => {
  const catalog = await readLocalFonts("darwin", (executable) => {
    expect(executable).toBe("/usr/bin/osascript");

    return Promise.resolve(
      JSON.stringify({
        sans: ["Helvetica Neue", " Avenir Next ", ".SF NS", "Avenir Next", "", "Bad\u0007Name"],
        monospace: ["SF Mono", "Menlo"],
      }),
    );
  });

  expect(catalog).toEqual({
    sans: ["Avenir Next", "Helvetica Neue"],
    monospace: ["Menlo", "SF Mono"],
  });
});

test("fontconfig families split by spacing, one entry per name on a line", async () => {
  const catalog = await readLocalFonts("linux", () =>
    Promise.resolve(
      [
        "DejaVu Sans,DejaVu Sans Condensed\t0",
        "DejaVu Sans Mono\t100",
        "Noto Sans\t",
        "no tab",
      ].join("\n"),
    ),
  );

  expect(catalog).toEqual({
    sans: ["DejaVu Sans", "DejaVu Sans Condensed", "Noto Sans"],
    monospace: ["DejaVu Sans Mono"],
  });
});

test("a platform with no font lister has no installed fonts to offer", async () => {
  expect(await readLocalFonts("win32")).toEqual({ sans: [], monospace: [] });
});
