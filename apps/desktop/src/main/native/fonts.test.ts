import { expect, test } from "vitest";
import { cachedFonts, readLocalFonts, runFile } from "./fonts.ts";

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

test("a font list that failed to read is read again the next time it is asked for", async () => {
  const catalog = { sans: ["Inter"], monospace: ["JetBrains Mono"] };
  const reads = [Promise.reject(new Error("osascript failed")), Promise.resolve(catalog)];
  let asked = 0;
  const fonts = cachedFonts(() => reads[asked++] ?? Promise.resolve(catalog));

  expect(await fonts()).toEqual({ sans: [], monospace: [] });
  expect(await fonts()).toEqual(catalog);
  expect(await fonts()).toEqual(catalog);
  expect(asked).toBe(2);
});

test("a font list read that hangs is stopped", async () => {
  const started = Date.now();

  await expect(runFile("/bin/sleep", ["5"], 50)).rejects.toThrow();
  expect(Date.now() - started).toBeLessThan(2000);
});
