import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, globSync, mkdtempDisposableSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { formatHex } from "../../../apps/desktop/src/renderer/theme/color.ts";
import { THEME_PRESETS } from "../../../apps/desktop/src/renderer/theme/theme-presets.ts";
import manifest from "../../elyx.json" with { type: "json" };

test("a clean design build supplies NDS styles and onboarding themes without app captures", () => {
  using workspace = mkdtempDisposableSync(join(tmpdir(), "nyte-design-"));
  const root = resolve(import.meta.dirname, "../../..");
  for (const folder of ["apps", "packages", "node_modules"]) {
    symlinkSync(join(root, folder), join(workspace.path, folder), "dir");
  }
  const design = join(workspace.path, "design");
  const members = ["nds", "prototypes/onboarding"];
  for (const project of members) {
    cpSync(join(root, "design", project), join(design, project), {
      recursive: true,
      filter: (file) => basename(dirname(file)) !== "tokens" && !["node_modules", "out", "foundations"].includes(basename(file)),
    });
  }
  writeFileSync(join(design, "elyx.json"), JSON.stringify({ ...manifest, workspace: { members } }));
  for (const project of members) {
    execFileSync("sh", ["kit/build.sh"], { cwd: join(design, project), stdio: "pipe" });
  }

  const styles = readFileSync(join(design, "nds/kit/out/nds.css"), "utf8");
  assert.match(styles, /--nyte-font-size-base\s*:/u);
  const onboarding = join(design, "prototypes/onboarding");
  assert.deepEqual(readdirSync(join(onboarding, "kit/out")), ["looks.js"]);
  for (const file of globSync("**/tokens/*.elyx", { cwd: design })) {
    assert.doesNotMatch(readFileSync(join(design, file), "utf8"), /#[0-9a-f]{6}/iu, file);
  }
  const looks = readFileSync(join(onboarding, "kit/out/looks.js"), "utf8");
  assert.match(looks, /"vercel": \{[^}]*"--nyte-theme-145": "light-dark\(oklch\(/u);
  const tokens = readFileSync(join(onboarding, "tokens/look.elyx"), "utf8");
  const samples = new Map([...tokens.matchAll(/^  ([\w-]+): oklch\(([\d.]+)%, ([\d.]+), ([\d.]+)deg\)/gmu)]
    .map(([, name, l, c, h]) => [name, formatHex({ l: Number(l) / 100, c: Number(c), h: Number(h) })]));
  for (const { id, colors } of THEME_PRESETS) {
    for (const mode of ["light", "dark"]) {
      for (const role of ["base", "accent"]) {
        const name = `${id}-${mode}-${role}`;
        assert.equal(samples.get(name), colors[mode][role], name);
      }
    }
  }
});
