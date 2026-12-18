import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { writeAtomically } from "./write-atomically.ts";

const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

test("writes to one file at once each land whole, and leave only the file", async () => {
  const folder = mkdtempSync(join(tmpdir(), "nyte-write-"));
  const path = join(folder, "kept");

  folders.push(folder);
  const contents = Array.from({ length: 8 }, (_, index) => `write ${String(index)}`);

  await Promise.all(contents.map((text) => writeAtomically(path, text)));

  expect(contents).toContain(readFileSync(path, "utf8"));
  expect(readdirSync(folder)).toEqual(["kept"]);
});
