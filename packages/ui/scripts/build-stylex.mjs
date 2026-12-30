import { execFileSync } from "node:child_process";
import { mkdtempSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";

const revision = "8aad6b615170471684021562e3898a2e0df594c9";
const modules = join(import.meta.dirname, "../node_modules");
const work = mkdtempSync(join(modules, ".stylex-build-"));
const source = join(work, "packages/@stylexjs/rust-plugin");
const output = join(modules, ".stylex-rust");

try {
  const git = (...args) => execFileSync("git", args, { cwd: work, stdio: "inherit" });
  git("init", "--quiet");
  git("fetch", "--depth=1", "https://github.com/meta/stylex.git", revision);
  git("checkout", "FETCH_HEAD", "--", "packages/@stylexjs/rust-plugin");
  execFileSync(process.execPath, ["scripts/build.cjs"], { cwd: source, stdio: "inherit" });
  rmSync(output, { recursive: true, force: true });
  renameSync(join(source, "js"), output);
} finally {
  rmSync(work, { recursive: true, force: true });
}
