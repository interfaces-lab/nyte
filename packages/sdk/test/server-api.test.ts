import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";

const root = resolve(import.meta.dirname, "..");

it("has the types server/schema.json generates, as server/app's TestSchemaFileIsCurrent keeps that file the server's", () => {
  const generated = execFileSync("pnpm", ["run", "--silent", "types"], {
    cwd: root,
    encoding: "utf8",
  });

  expect(
    readFileSync(resolve(root, "src/server/api.gen.ts"), "utf8"),
    "src/server/api.gen.ts is out of date: run `pnpm --dir packages/sdk generate` and commit what it changes",
  ).toBe(generated);
});
