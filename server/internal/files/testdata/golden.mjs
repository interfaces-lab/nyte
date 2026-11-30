// Writes golden.json: what the kernel's own files code answers for the
// fixture in tree.json. The Go parity test builds the same fixture and
// compares. Run from the repository root:
//   node server/internal/files/testdata/golden.mjs
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { encodeOutput } from "../../../../packages/schema/src/index.ts";
import { localFiles } from "../../../../packages/host/src/local/files/files.ts";

const here = import.meta.dirname;
const spec = JSON.parse(readFileSync(join(here, "tree.json"), "utf8"));

const build = (root) => {
  for (const [path, contents] of Object.entries(spec.files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), contents);
  }
  for (const [path, target] of Object.entries(spec.symlinks)) symlinkSync(target, join(root, path));
  for (const path of spec.fifos) execFileSync("mkfifo", [join(root, path)]);
  for (const path of spec.unreadable) chmodSync(join(root, path), 0o000);
};

const buildWide = (root) => {
  for (let d = 0; d < spec.wide.dirs; d += 1) {
    const dir = join(root, `d${d}`);
    mkdirSync(dir);
    for (let f = 0; f < spec.wide.files; f += 1) writeFileSync(join(dir, `f${String(f).padStart(5, "0")}`), "");
  }
};

const frames = async (files, input, root) => {
  const out = [];
  for await (const frame of files.scan(input)) {
    out.push(JSON.stringify(encodeOutput("files.scan", frame)).replaceAll(root, "$ROOT"));
  }
  return out;
};

const scratch = realpathSync(mkdtempSync(join(tmpdir(), "nyte-files-golden-")));
const root = join(scratch, "tree");
const wide = join(scratch, "wide");
mkdirSync(root);
mkdirSync(wide);

try {
  build(root);
  buildWide(wide);
  const files = localFiles(root);
  const golden = { scan: {}, stat: {}, bytes: {} };

  for (const { name, directory, ignored } of spec.cases) {
    golden.scan[name] = await frames(files, { directory: directory.replace("$ROOT", root), ignored }, root);
  }

  const wideFrames = await frames(localFiles(wide), { ignored: "exclude" }, wide);
  golden.wide = {
    frames: wideFrames.length,
    sha256: createHash("sha256").update(wideFrames.join("\n")).digest("hex"),
    last: wideFrames.slice(-2),
  };

  for (const path of spec.stats) {
    golden.stat[path] = JSON.stringify(encodeOutput("files.stat", await files.stat(path)));
  }

  const reader = await files.bytes("a.txt");
  const chunks = [];
  for await (const chunk of reader.chunks()) chunks.push(chunk);
  golden.bytes["a.txt"] = {
    mime: reader.mime,
    meta: JSON.stringify({ size: reader.size, mime: reader.mime, headers: { "X-Nyte-Version": reader.version } }),
    contents: Buffer.concat(chunks).toString("utf8"),
  };

  writeFileSync(join(here, "golden.json"), `${JSON.stringify(golden, null, 2)}\n`);
} finally {
  for (const path of spec.unreadable) chmodSync(join(root, path), 0o755);
  rmSync(scratch, { recursive: true, force: true });
}
