#!/usr/bin/env node
// Writes assets/icons.generated.js: the app's icon set as SVG bodies, by icon name.
// The file is git-ignored because it holds whichever set is installed (Central or Lucide).
// Run it once before opening index.html: node docs/transcript-mockups/icons.mjs
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const here = import.meta.dirname;
const ui = join(here, "../../packages/ui");
const work = mkdtempSync(join(tmpdir(), "nyte-mock-icons-"));
const entry = join(ui, "src/mock-icons-entry.tsx");

writeFileSync(
  entry,
  `import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { GLYPHS } from "./glyphs/selected.generated.ts";
const out = {};
for (const [name, Glyph] of Object.entries(GLYPHS)) {
  const svg = renderToStaticMarkup(createElement(Glyph, { size: 16 }));
  const masked = /<g fill="none" style="color:#fff">(.*)<\\/g><\\/mask>/s.exec(svg);
  out[name] = masked ? masked[1] : svg.replace(/^<svg[^>]*>|<\\/svg>$/g, "");
}
console.log("window.ICONS = " + JSON.stringify(out) + ";");
`,
);

try {
  const bundle = join(work, "icons.cjs");
  execFileSync(
    "pnpm",
    [
      "exec",
      "esbuild",
      entry,
      "--bundle",
      "--platform=node",
      "--format=cjs",
      "--jsx=automatic",
      "--log-level=error",
      `--outfile=${bundle}`,
    ],
    { cwd: ui, stdio: "inherit" },
  );
  writeFileSync(
    join(here, "assets/icons.generated.js"),
    execFileSync("node", [bundle], { maxBuffer: 64 << 20 }),
  );
} finally {
  rmSync(entry);
  rmSync(work, { recursive: true });
}
