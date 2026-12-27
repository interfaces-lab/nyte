import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import pin from "../server/scripts/ghostty-vt.json" with { type: "json" };

const script = fileURLToPath(new URL("../server/scripts/vt.sh", import.meta.url));

const FAKE_GO = `#!/bin/sh
case "$1 $2" in
  'env GOOS' | 'env GOHOSTOS') echo darwin ;;
  'env GOARCH' | 'env GOHOSTARCH') echo arm64 ;;
  *) printf '%s\\n' "$GOFLAGS" ;;
esac
`;

function goFlags(t, command, flags) {
  const scratch = mkdtempSync(join(tmpdir(), "nyte-vt-tags-"));

  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const bin = join(scratch, "bin");
  const slice = join(scratch, "cache", pin.tag.replace(/^vt-/u, ""), "darwin-arm64");

  mkdirSync(bin);
  mkdirSync(slice, { recursive: true });
  writeFileSync(join(bin, "go"), FAKE_GO, { mode: 0o755 });
  writeFileSync(join(slice, ".stamp"), `${pin.sourceSha256} ${pin.depsSha256} aarch64-macos 1\n`);

  const { GOFLAGS: _inherited, ...env } = process.env;

  const run = spawnSync("sh", [script, ...command], {
    encoding: "utf8",
    env: {
      ...env,
      ...(flags === undefined ? {} : { GOFLAGS: flags }),
      PATH: `${bin}:${process.env.PATH}`,
      NYTE_VT_CACHE: join(scratch, "cache"),
    },
    timeout: 20_000,
  });

  assert.equal(run.status, 0, run.stderr);

  return run.stdout.trim().split(" ");
}

void test("a Go command through vt.sh omits Tailscale's peer API server, as a release does", (t) => {
  assert.deepEqual(goFlags(t, ["go", "build", "./cmd/nyte"]), ["-tags=ts_omit_peerapiserver"]);
});

void test("the caller's own GOFLAGS come after vt.sh's tags, so its -tags win", (t) => {
  assert.deepEqual(goFlags(t, ["go", "build", "./cmd/nyte"], "-tags=mine -mod=readonly"), [
    "-tags=ts_omit_peerapiserver",
    "-tags=mine",
    "-mod=readonly",
  ]);
});

void test("go test still ends a package after 4 minutes", (t) => {
  assert.deepEqual(goFlags(t, ["go", "test", "./chats/"]), [
    "-tags=ts_omit_peerapiserver",
    "-timeout=4m",
  ]);
});
