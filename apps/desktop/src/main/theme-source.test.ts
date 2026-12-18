import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { themeSource } from "./theme-source.ts";

const folders: string[] = [];

function file(): string {
  const folder = mkdtempSync(join(tmpdir(), "nyte-theme-"));

  folders.push(folder);

  return join(folder, "theme");
}

afterEach(() => {
  for (const folder of folders.splice(0)) {
    chmodSync(folder, 0o700);
    rmSync(folder, { recursive: true, force: true });
  }
});

test("a theme a window asked for is the next launch's, before any window can ask", async () => {
  const path = file();

  expect(themeSource(path).kept).toBe("system");

  await themeSource(path).keep("dark");
  expect(readFileSync(path, "utf8")).toBe("dark");
  expect(themeSource(path).kept).toBe("dark");
});

test("a kept file that names no theme is the system's", () => {
  const path = file();

  writeFileSync(path, "sepia");
  expect(themeSource(path).kept).toBe("system");
});

test("themes asked for at once are kept in the order asked, the last on disk", async () => {
  for (let round = 0; round < 20; round += 1) {
    const path = file();
    const source = themeSource(path);

    await Promise.all([source.keep("dark"), source.keep("light")]);

    expect(readFileSync(path, "utf8")).toBe("light");
    expect(source.kept).toBe("light");
    expect(readdirSync(dirname(path))).toEqual(["theme"]);
  }
});

test("a theme whose write failed is written when it is asked for again", async () => {
  const path = file();
  const source = themeSource(path);

  await source.keep("dark");
  chmodSync(dirname(path), 0o500);
  await expect(source.keep("light")).rejects.toThrow();
  chmodSync(dirname(path), 0o700);

  await source.keep("light");
  expect(readFileSync(path, "utf8")).toBe("light");
  expect(themeSource(path).kept).toBe("light");
});
