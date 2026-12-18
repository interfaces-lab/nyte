import { deepEqual, equal } from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const oxlintBin = fileURLToPath(
  new URL("../../../node_modules/oxlint/bin/oxlint", import.meta.url),
);
const pluginPath = fileURLToPath(new URL("./index.ts", import.meta.url));

const cases = [
  {
    rule: "nyte-ios/theme-values",
    files: {
      "src/chat/rejected.tsx": `const accent = "#0A84FF";
const scrim = { backgroundColor: "rgba(0, 0, 0, 0.4)" };
const label = { fontSize: 15 };
const glyph = <Text fontSize={-1} />;
const shadow = "hsl(220 10% 20%)";`,
      "src/chat/accepted.tsx": `const accent = theme.accent;
const anchor = "#section";
const label = { fontSize: typeScale.body.fontSize };
const glyph = <Text fontSize={size} />;
const tint = "blue";
const hash = "#1";`,
    },
    rejected: { "src/chat/rejected.tsx": [1, 2, 3, 4, 5] },
  },
  {
    rule: "nyte-ios/css-line-height",
    files: {
      "src/chat/rejected.tsx": `const styles = css.create({
  body: { lineHeight: 24 },
  nested: { ":is(*)": { lineHeight: 1.4 } },
  scaled: { lineHeight: typeScale.body.lineHeight },
});`,
      "src/chat/accepted.tsx": `const styles = css.create({
  body: { lineHeight: "24px" },
  role: { ...type.body },
});
const native = StyleSheet.create({ input: { lineHeight: typeScale.body.lineHeight } });`,
    },
    rejected: { "src/chat/rejected.tsx": [2, 3, 4] },
  },
  {
    rule: "nyte-ios/flat-source",
    files: {
      "src/top.ts": "export const top = 1;",
      "src/chat/deep/nested.ts": "export const nested = 1;",
      "src/utils/format.ts": "export const format = 1;",
      "src/chat/index.ts": "export const chat = 1;",
      "src/chat/barrel.ts": `export * from "./screen.tsx";
export { row } from "./row.tsx";`,
      "src/chat/screen.tsx": `export { row } from "./row.tsx";
export const screen = 1;`,
      "src/app/index.tsx": "export default function Route() {}",
      "src/app/chat/[id].tsx": "export default function Route() {}",
      "test/deep/helper.ts": "export const helper = 1;",
    },
    rejected: {
      "src/top.ts": [1],
      "src/chat/deep/nested.ts": [1],
      "src/utils/format.ts": [1],
      "src/chat/index.ts": [1],
      "src/chat/barrel.ts": [1],
    },
  },
  {
    rule: "nyte-ios/hermes-apis",
    files: {
      "src/chat/a.ts": `const words = new Intl.Segmenter("en");
const list = Intl.ListFormat;
const all = await Array.fromAsync(items);
const escaped = globalThis.RegExp.escape(text);
const plural = new globalThis.Intl.PluralRules();
const guarded = typeof Intl.Segmenter === "function";
const date = new Intl.DateTimeFormat();
const back = items.toReversed();
const sorted = items.toSorted();
const iterated = Iterator.from(items);`,
    },
    rejected: { "src/chat/a.ts": [1, 2, 3, 4, 5] },
  },
];

await test("iOS rules reject their targets and accept the idioms around them", async () => {
  const directory = await mkdtemp(join(tmpdir(), "nyte-ios-lint-"));

  try {
    for (const { rule, files, rejected } of cases) {
      const root = join(directory, rule.split("/")[1] ?? rule);
      const config = join(root, "oxlintrc.json");

      await mkdir(root, { recursive: true });
      await writeFile(join(root, "package.json"), "{}");
      await writeFile(
        config,
        JSON.stringify({
          categories: { correctness: "off" },
          jsPlugins: [pluginPath],
          rules: { [rule]: "error" },
        }),
      );

      for (const [path, text] of Object.entries(files)) {
        await mkdir(dirname(join(root, path)), { recursive: true });
        await writeFile(join(root, path), text);
      }

      const result = spawnSync(
        process.execPath,
        [
          oxlintBin,
          "--config",
          config,
          "-f",
          "json",
          ...Object.keys(files).map((path) => join(root, path)),
        ],
        { encoding: "utf8" },
      );

      equal(result.error, undefined);
      const diagnostics = JSON.parse(result.stdout).diagnostics;

      for (const path of Object.keys(files)) {
        const lines = diagnostics
          .filter((diagnostic) => diagnostic.filename === join(root, path))
          .map((diagnostic) => diagnostic.labels[0]?.span.line ?? 0)
          .toSorted((left, right) => left - right);

        deepEqual(lines, rejected[path] ?? [], `${rule} ${path}`);
      }
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
