import { spawnSync } from "node:child_process";
import { join } from "node:path";
import packageMetadata from "../package.json" with { type: "json" };
import { restoreDesktopAssets } from "./assets.mjs";

const desktopRoot = join(import.meta.dirname, "..");

const args = process.argv.slice(2);

const packageIndex = args.indexOf("--package");

const shouldPackage = packageIndex !== -1;

const PLATFORM_FLAGS = new Set(["--mac", "-m", "--linux", "-l", "--win", "-w"]);

const requestedBuilderArgs = shouldPackage ? args.slice(packageIndex + 1) : [];

const builderArgs =
  shouldPackage && !requestedBuilderArgs.some((argument) => PLATFORM_FLAGS.has(argument))
    ? [...requestedBuilderArgs, "--mac"]
    : requestedBuilderArgs;

const assetsIndex = args.indexOf("--assets");

const assets = assetsIndex === -1 ? undefined : args[assetsIndex + 1];

if (assetsIndex !== -1) {
  if (
    !shouldPackage ||
    assets === undefined ||
    assets.startsWith("-") ||
    assetsIndex + 1 >= packageIndex
  ) {
    fail("Use --assets <directory> before --package.", 2);
  }
  try {
    restoreDesktopAssets(assets, desktopRoot);
  } catch (error) {
    fail(error.message, 1);
  }
}

const stages = [
  { title: "Compile main, preload, renderer", run: () => node("scripts/compile.mjs") },
  {
    title: "Startup budgets",
    run: () =>
      node(
        "scripts/check-startup-bundle.mjs",
        ...(args.includes("--warn-budgets") ? ["--warn-budgets"] : []),
      ),
  },
];

if (shouldPackage) {
  stages.push({
    title: `Package ${builderArgs.join(" ")}`,
    run: () => node("../../vendor/electron-builder/cli.js", ...builderArgs),
  });
}

process.stdout.write(`${packageMetadata.name} ${packageMetadata.version}\n`);

for (const stage of stages) {
  const status = stage.run();
  if (status !== 0) fail(`✗ ${stage.title} failed (exit ${status})`, 1);
  process.stdout.write(`✓ ${stage.title}\n`);
}

function node(script, ...rest) {
  return (
    spawnSync(process.execPath, [script, ...rest], { cwd: desktopRoot, stdio: "inherit" }).status ??
    1
  );
}

function fail(message, code) {
  process.stderr.write(`${message}\n`);
  process.exit(code);
}
