import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import solidPlugin from "@opentui/solid/bun-plugin";
import { valid } from "semver";
import { VERSION } from "../src/version.ts";

const destination = fileURLToPath(new URL("../dist/", import.meta.url));

const name = process.platform === "win32" ? "nyte-tui.exe" : "nyte-tui";

const version = process.env["NYTE_RELEASE_VERSION"] ?? VERSION;

const aot = process.env["NYTE_TUI_JIT"] !== "1";

const EXPECTED_WARNINGS_FROM = "/node_modules/@opentui/core/";

const started = performance.now();

let directory: string | undefined;

try {
  if (valid(version) !== version) throw new Error(`Invalid release version: ${version}`);
  await mkdir(destination, { recursive: true });
  directory = await mkdtemp(join(destination, ".nyte-build-"));
  const executable = join(directory, name);

  const result = await Bun.build({
    entrypoints: [fileURLToPath(new URL("../src/index.ts", import.meta.url))],
    target: "bun",
    plugins: [solidPlugin],
    define: {
      "process.env.OPENTUI_LIBC": JSON.stringify(process.env["OPENTUI_LIBC"] ?? "glibc"),
      NYTE_BUILT_VERSION: JSON.stringify(version),
    },
    format: "esm",
    minify: true,
    compile: {
      outfile: executable,
      aot,
      autoloadBunfig: false,
      autoloadDotenv: false,
      trim: true,
    },
  });

  if (!result.success) {
    throw new Error(
      result.logs.map((log) => log.message).join("\n") || "Bundle failed with empty logs",
    );
  }

  for (const log of result.logs) {
    const file = log.position?.file.replaceAll("\\", "/") ?? "";

    if (!file.includes(EXPECTED_WARNINGS_FROM)) {
      process.stderr.write(
        `${log.level}: ${log.message} (${file}:${String(log.position?.line ?? 0)})\n`,
      );
    }
  }

  if (process.platform === "darwin") {
    const signed = spawnSync("codesign", ["--force", "--sign", "-", executable], {
      stdio: ["ignore", "pipe", "pipe"],
    });

    if (signed.error) throw signed.error;

    if (signed.status !== 0) throw new Error(`codesign failed: ${signed.stderr.toString()}`);
  }

  await rename(executable, join(destination, name));
  await writeFile(join(destination, "nyte-tui.version"), `${version}\n`);
  process.stdout.write(
    `Built apps/tui/dist/${name} (${aot ? "AOT" : "JIT"}) in ${((performance.now() - started) / 1000).toFixed(1)}s\n`,
  );
} catch (cause) {
  process.stderr.write(`Build failed: ${cause instanceof Error ? cause.message : String(cause)}\n`);
  process.exitCode = 1;
} finally {
  if (directory) await rm(directory, { recursive: true, force: true }).catch(() => undefined);
}
