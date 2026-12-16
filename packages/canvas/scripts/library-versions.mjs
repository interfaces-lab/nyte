import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const target = fileURLToPath(new URL("../src/protocol/canvas-libraries.ts", import.meta.url));

const { dependencies } = JSON.parse(
  await readFile(new URL("../package.json", import.meta.url), "utf8"),
);

const LIBRARIES = [
  "three",
  "d3-array",
  "d3-scale",
  "d3-shape",
  "d3-hierarchy",
  "d3-force",
  "recharts",
  ...Object.keys(dependencies).filter((name) => name.startsWith("@nivo/")),
];

const catalog = [
  "export const CANVAS_LIBRARY_VERSIONS = {",
  ...LIBRARIES.map(
    (name) => `  ${/^[a-z]+$/.test(name) ? name : `"${name}"`}: "${dependencies[name]}",`,
  ),
  "} as const;",
  "",
].join("\n");

if (process.argv.includes("--check")) {
  if ((await readFile(target, "utf8")) !== catalog) {
    process.stderr.write(
      `${target} is stale for the installed libraries. Run: pnpm --dir packages/canvas libraries\n`,
    );
    process.exit(1);
  }
} else {
  await writeFile(target, catalog);
  process.stdout.write(`${target}: ${LIBRARIES.join(", ")}\n`);
}
