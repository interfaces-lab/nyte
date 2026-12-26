import { deepEqual } from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";

import repositoryConfig from "../../oxlint.config.ts";

const repository = resolve(import.meta.dirname, "../..");

const stylex = `import * as stylex from "@stylexjs/stylex";
import { appearance, role } from "@nyte-ai/ui/styles/vars.stylex";
const radius = "12px";
export const styles = stylex.create({`;

const cases = [
  {
    rule: "nyte-design/composited-loops",
    files: {
      "a.ts": `import { create, keyframes } from "@stylexjs/stylex";
const pulse = keyframes({ "0%, 100%": { color: "red" }, "50%": { opacity: 0.5 } });
const turn = keyframes({ to: { rotate: "360deg" } });
const flash = keyframes({ from: { backgroundColor: "red" } });
export const styles = create({
  pulse: { animationName: { default: pulse, ":hover": "none" }, animationIterationCount: "infinite" },
  turn: { animationName: turn, animationIterationCount: "infinite" },
  flash: { animationName: flash, animationIterationCount: 1 },
});`,
    },
    rejected: { "a.ts": [2] },
  },
  {
    rule: "nyte-design/no-important",
    files: {
      "a.ts": `${stylex}
  forced: { color: "inherit !important" },
  spaced: { display: { default: "flex", ":disabled": "none ! important" } },
  dynamic: (width: string) => ({ width: \`\${width} !important\` }),
  plain: { color: role.contentPrimary, display: "flex" },
});`,
    },
    rejected: { "a.ts": [5, 6, 7] },
  },
  {
    rule: "nyte-design/no-all-caps",
    files: {
      "a.ts": `${stylex}
  eyebrow: { textTransform: "uppercase", letterSpacing: "0.06em" },
  hovered: { textTransform: { default: "none", ":hover": "uppercase" } },
  smallCaps: { fontVariantCaps: "all-small-caps" },
  variant: { fontVariant: "small-caps tabular-nums" },
  plain: { textTransform: "none", fontVariant: "tabular-nums" },
});`,
    },
    rejected: { "a.ts": [5, 6, 7, 8] },
  },
  {
    rule: "nyte-design/material-blur",
    files: {
      "a.ts": `${stylex}
  frosted: { backdropFilter: "blur(20px) saturate(180%)" },
  prefixed: { WebkitBackdropFilter: \`blur(\${radius})\` },
  conditional: { backdropFilter: { default: "none", ":hover": "blur(4px)" } },
  material: { backgroundColor: role.popupMaterial, backdropFilter: appearance.popupMaterialFilter },
  off: { backdropFilter: "none" },
  motion: { filter: "blur(2px)" },
});`,
    },
    rejected: { "a.ts": [5, 6, 7] },
  },
  {
    rule: "nyte-copy/plain-punctuation",
    files: {
      "a.tsx": `export const view = (count?: number) => (
  <section>
    <p>Saved — you can close this window.</p>
    <p>All set!</p>
    <Button aria-label="Start now!">Go</Button>
    <Row title="Model — cost per chat" description={"Fast!"} />
    <p>{count ?? "—"}</p>
    <td>—</td>
    <p>Saved. You can close this window.</p>
    <code>a != b</code>
    <Link href="/docs/a—b" className="x!" />
    <Row title={\`\${String(count)} — total\`} />
  </section>
);`,
    },
    rejected: { "a.tsx": [3, 4, 5, 6, 6, 12] },
  },
  {
    rule: "nyte-copy/curly-apostrophes",
    files: {
      "a.tsx": `export const view = (name: string, open: boolean) => (
  <section>
    <p>It isn't here.</p>
    <p>It isn’t here.</p>
    <Button aria-label={open ? "Don't" : "Do"} className="it's" />
    <Row title={\`Couldn't open \${name}\`} />
    <code>const quote = 'a';</code>
  </section>
);
toast.add({ title: "Couldn't copy", id: "can't" });
throw new Error("Couldn't happen");`,
    },
    rejected: { "a.tsx": [3, 5, 6, 10] },
  },
  {
    rule: "nyte-code/no-snake-case-fields",
    files: {
      "a.ts": `interface Turn { readonly created_at: string }
interface View { readonly createdAt: string; readonly "x-y": string; readonly id: string }`,
    },
    rejected: { "a.ts": [1] },
  },
  {
    rule: "nyte-ios/theme-values",
    files: {
      "src/chat/a.tsx": `const accent = "#0A84FF";
const scrim = { backgroundColor: "rgba(0, 0, 0, 0.4)" };
const label = { fontSize: 15 };
const glyph = <Text fontSize={12} />;
const shadow = "hsl(220 10% 20%)";
const fine = [theme.accent, "#section", "blue", "#1", { fontSize: typeScale.body.fontSize }];
const sized = <Text fontSize={size} />;`,
    },
    rejected: { "src/chat/a.tsx": [1, 2, 3, 4, 5] },
  },
  {
    rule: "nyte-ios/css-line-height",
    files: {
      "src/chat/a.tsx": `const styles = css.create({
  body: { lineHeight: 24 },
  nested: { ":is(*)": { lineHeight: 1.4 } },
  scaled: { lineHeight: typeScale.body.lineHeight },
  fixed: { lineHeight: "24px" },
});
const native = StyleSheet.create({ input: { lineHeight: typeScale.body.lineHeight } });`,
    },
    rejected: { "src/chat/a.tsx": [2, 3, 4] },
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
      "src/app/chat/[id].tsx": "export default function Route() {}",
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

await test("each rule flags its targets and passes the idioms around them", async () => {
  const directory = await mkdtemp(join(tmpdir(), "nyte-rules-"));
  const jsPlugins = repositoryConfig.jsPlugins.map((plugin) => resolve(repository, plugin));

  try {
    for (const { rule, files, rejected } of cases) {
      const root = join(directory, rule.replace("/", "-"));
      const config = join(root, "oxlintrc.json");
      const paths = Object.keys(files).map((path) => join(root, path));

      for (const [path, text] of Object.entries(files)) {
        await mkdir(dirname(join(root, path)), { recursive: true });
        await writeFile(join(root, path), text);
      }
      await writeFile(
        config,
        JSON.stringify({
          categories: { correctness: "off" },
          jsPlugins,
          rules: { [rule]: "error" },
        }),
      );

      const result = spawnSync(
        process.execPath,
        [
          join(repository, "node_modules/oxlint/bin/oxlint"),
          "--config",
          config,
          "-f",
          "json",
          ...paths,
        ],
        { encoding: "utf8" },
      );
      const diagnostics = JSON.parse(result.stdout).diagnostics;

      for (const path of Object.keys(files)) {
        const lines = diagnostics
          .filter((diagnostic) => diagnostic.filename === join(root, path))
          .map((diagnostic) => diagnostic.labels[0].span.line)
          .toSorted((left, right) => left - right);

        deepEqual(lines, rejected[path] ?? [], `${rule} ${path}`);
      }
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
