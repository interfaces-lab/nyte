import { globSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import path from "node:path";
import { setTimeout as pause } from "node:timers/promises";

console.log("1/2 Compile main, preload, renderer");
await pause(12_000);
rmSync("out", { recursive: true, force: true });

for (const file of globSync("src/**/*.ts")) {
  const to = path.join("out", path.relative("src", file)).replace(/\.ts$/u, ".js");
  const code = stripTypeScriptTypes(readFileSync(file, "utf8")).replaceAll('.ts"', '.js"');
  mkdirSync(path.dirname(to), { recursive: true });
  writeFileSync(to, code);
}

console.log("2/2 Check the preload");

for (const file of globSync("out/preload/*.js")) {
  const imports = [...readFileSync(file, "utf8").matchAll(/from "([^"]+)"/gu)].map(
    ([, name]) => name,
  );
  const external = imports.filter((name) => name !== "electron");
  if (external.length === 0) continue;
  console.error(`✗ ${file} contains external requires: ${external.join(", ")}`);
  rmSync("out", { recursive: true });
  process.exit(1);
}

console.log("✓ Built out/");
