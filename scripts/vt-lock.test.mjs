import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import pin from "../server/scripts/ghostty-vt.json" with { type: "json" };

const script = fileURLToPath(new URL("../server/scripts/vt.sh", import.meta.url));

void test("vt.sh takes a lock whose owner died before it wrote its pid", (t) => {
  const scratch = mkdtempSync(join(tmpdir(), "nyte-vt-lock-"));

  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const bin = join(scratch, "bin");
  const slice = join(scratch, "cache", pin.tag.replace(/^vt-/u, ""), "darwin-arm64");
  const lock = `${slice}.lock`;

  mkdirSync(bin);
  mkdirSync(slice, { recursive: true });
  mkdirSync(lock);
  const stamp = `${pin.sourceSha256} ${pin.depsSha256} aarch64-macos 1`;

  for (const [name, body] of [
    ["go", `case "$2" in *OS) echo darwin ;; *) echo arm64 ;; esac`],
    ["sleep", `echo "${stamp}" > "${slice}/.stamp"`],
  ]) {
    writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  }
  const run = spawnSync("sh", [script], {
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      NYTE_VT_CACHE: join(scratch, "cache"),
    },
    timeout: 20_000,
  });

  assert.equal(run.signal, null, "vt.sh waited for ever on a lock nobody holds");
  assert.equal(run.stdout.trim(), slice, run.stderr);
  assert.ok(!existsSync(lock), "vt.sh left its lock behind");
});
