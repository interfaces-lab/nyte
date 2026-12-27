import assert from "node:assert/strict";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { bundleCentralImports } from "../vite-dev-plugins.ts";

const central = readFileSync(
  new URL("../../../packages/ui/src/glyphs/central.tsx", import.meta.url),
  "utf8",
);

const installed = ["central-icons", "central-icons-filled"]
  .map((name) => [name, fileURLToPath(new URL(`../../../node_modules/${name}`, import.meta.url))])
  .filter(([, dir]) => existsSync(dir));

void test("every Central icon the UI imports comes from one module per package", (t) => {
  if (installed.length < 2) {
    t.skip("Central Icons aren't installed here");

    return;
  }

  const packages = Object.fromEntries(installed.map(([name, dir]) => [name, realpathSync(dir)]));
  const bundled = bundleCentralImports(central, packages);

  assert.ok(bundled !== null, "central.tsx imports no Central icon the plugin knows");
  assert.doesNotMatch(bundled.code, /from\s*["']central-icons/u);
  assert.equal(bundled.modules.size, installed.length);

  for (const [id, code] of bundled.modules) {
    const imports = bundled.code.matchAll(
      new RegExp(String.raw`import \{ (\w+)(?: as \w+)? \} from "${id}";`, "gu"),
    );
    const names = [...imports].map(([, name]) => name);

    assert.ok(names.length > 0, `${id} is imported by nothing`);

    for (const name of names) {
      assert.match(
        code,
        new RegExp(String.raw`export (?:const ${name} =|\{(?: \w+ as)? ${name} \})`, "u"),
        `${id} doesn't export ${name}`,
      );
    }
  }
});

void test("a file that imports no Central icon is left alone", () => {
  assert.equal(bundleCentralImports('import { Button } from "./button.tsx";\n', {}), null);
});
