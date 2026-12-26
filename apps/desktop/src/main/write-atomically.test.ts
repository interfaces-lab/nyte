import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { temporaryFolder } from "../../test/temporary-folder.ts";
import { writeAtomically } from "./write-atomically.ts";

test("writes to one file at once each land whole, and leave only the file", async () => {
  const folder = temporaryFolder("nyte-write-");
  const path = join(folder, "kept");

  const contents = Array.from({ length: 8 }, (_, index) => `write ${String(index)}`);

  await Promise.all(contents.map((text) => writeAtomically(path, text)));

  expect(contents).toContain(readFileSync(path, "utf8"));
  expect(readdirSync(folder)).toEqual(["kept"]);
});
