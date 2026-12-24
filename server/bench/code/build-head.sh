#!/bin/sh
# Builds nyte, the agent beside it and this bench from the commit HEAD names,
# whatever else is in the work tree. Other sessions edit this checkout, and a
# binary that holds half of their work measures nothing that was committed.
#
#   sh bench/code/build-head.sh <folder>        from server/
#
# Go reads each file that differs from HEAD through an overlay, and esbuild
# reads every file of the repository from git. <folder>/COMMIT says which
# commit it was.
set -eu

out=${1:?name the folder to build into}
mkdir -p "$out"
out=$(cd "$out" && pwd)
root=$(git rev-parse --show-toplevel)
commit=$(git rev-parse HEAD)
work="$out/head"
rm -rf "$work"
mkdir -p "$work"

cd "$root"
differs() { git status --porcelain=v1 --untracked-files=all --no-renames -- server; }
differs >"$work/before"
python3 - "$root" "$commit" "$work" <<'PY'
import json, os, subprocess, sys
root, commit, work = sys.argv[1:]
replace = {}
for line in open(os.path.join(work, "before")):
    path = line[3:].rstrip("\n").strip('"')
    shown = subprocess.run(["git", "-C", root, "show", f"{commit}:{path}"], capture_output=True)
    if shown.returncode:
        replace[os.path.join(root, path)] = ""  # HEAD has no such file.
        continue
    held = os.path.join(work, "files", path)
    os.makedirs(os.path.dirname(held), exist_ok=True)
    with open(held, "wb") as f:
        f.write(shown.stdout)
    replace[os.path.join(root, path)] = held
with open(os.path.join(work, "overlay.json"), "w") as f:
    json.dump({"Replace": replace}, f, indent=1)
print(f"{len(replace)} files of server/ differ from {commit[:10]} and are read from it")
PY

cd "$root/server"
sh scripts/build.sh -overlay "$work/overlay.json" -o "$out/nyte"
sh scripts/vt.sh go build -overlay "$work/overlay.json" -tags codebench -o "$out/codebench" ./bench/code

cd "$root/packages/agent"
git show "$commit:packages/agent/scripts/build.ts" >"$work/build.ts"
COMMIT=$commit ROOT=$root OUT=$out node --input-type=module - <<'JS'
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, unlinkSync } from "node:fs";
import path from "node:path";

const { COMMIT, ROOT, OUT } = process.env;
const head = {
  name: "head",
  setup(build) {
    build.onLoad({ filter: /.*/, namespace: "file" }, ({ path: file }) => {
      const own = path.relative(ROOT, file);
      if (own.startsWith("..") || own.split(path.sep).includes("node_modules")) return undefined;
      const contents = execFileSync("git", ["-C", ROOT, "show", `${COMMIT}:${own}`], { maxBuffer: 1 << 28 });
      const loader = { ".ts": "ts", ".tsx": "tsx", ".js": "js", ".mjs": "js", ".cjs": "js", ".json": "json" }[path.extname(file)];
      if (loader === undefined) throw new Error(`no loader for ${own}`);
      return { contents, loader, resolveDir: path.dirname(file) };
    });
  },
};
globalThis.headPlugin = head;
const script = readFileSync(path.join(OUT, "head", "build.ts"), "utf8")
  .replaceAll('"dist/', `"${OUT}/`)
  .replaceAll("bundle: true,", "bundle: true, plugins: [globalThis.headPlugin],");
// It runs from the package's own folder, where its imports resolve.
const at = path.join(ROOT, "packages/agent", `.build-head-${process.pid}.mjs`);
writeFileSync(at, script);
try {
  await import(at);
} finally {
  unlinkSync(at);
}
JS

cd "$root"
differs >"$work/after"
if ! cmp -s "$work/before" "$work/after"; then
  echo "server/ changed while it was built: run this again" >&2
  exit 1
fi
rm -rf "$work"
echo "$commit" >"$out/COMMIT"
echo "built $commit into $out"
