import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, lstat, mkdir, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
// oxlint-disable-next-line nyte-code/no-cross-package-relative-imports -- repo build scripts share scripts/terminal.mjs without making root a package dependency
import { createTerminal } from "../../../scripts/terminal.mjs";

const term = createTerminal();

const root = await realpath(fileURLToPath(new URL("../../../", import.meta.url)));

const outputs = ["apps/desktop/out/renderer"];

async function sourceIdentity() {
  const status = execFileSync("git", ["status", "--porcelain", "--untracked-files=all"], {
    cwd: root,
    encoding: "utf8",
  });

  if (status.trim() !== "") {
    throw new Error("Desktop assets require a clean checkout. Use a separate worktree.");
  }

  for (const dir of ["apps/desktop"]) {
    const entries = await readdir(join(root, dir));

    if (
      entries.some((entry) =>
        [".env", ".env.local", ".env.production", ".env.production.local"].includes(entry),
      )
    ) {
      throw new Error(
        `Remove ${dir}/.env build files and pass VITE_ configuration through the environment.`,
      );
    }
  }

  return {
    commit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
    lockfile: createHash("sha256")
      .update(await readFile(join(root, "pnpm-lock.yaml")))
      .digest("hex"),
    environment: Object.fromEntries(
      Object.entries(process.env).filter(([name]) => name.startsWith("VITE_")),
    ),
  };
}

async function externalDirectory(directory) {
  const resolved = resolve(directory);
  const absolute = join(await realpath(dirname(resolved)), basename(resolved));
  const path = relative(root, absolute);

  if (path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path)) {
    throw new Error("Keep the desktop asset bundle outside the checkout.");
  }

  return absolute;
}

async function inventory(directory) {
  const files = [];

  async function visit(path) {
    const info = await lstat(join(directory, path));

    if (info.isDirectory()) {
      const entries = await readdir(join(directory, path));

      for (const entry of entries.sort()) {
        if (entry.includes("\\")) throw new Error(`Non-portable asset path: ${path}/${entry}`);
        await visit(`${path}/${entry}`);
      }

      return;
    }

    if (!info.isFile()) throw new Error(`Desktop assets must be regular files: ${path}`);
    files.push({
      path,
      sha256: createHash("sha256")
        .update(await readFile(join(directory, path)))
        .digest("hex"),
    });
  }

  for (const path of ["apps", "apps/desktop", "apps/desktop/out"]) {
    if (!(await lstat(join(directory, path))).isDirectory()) {
      throw new Error(`Desktop asset directory is not a regular directory: ${path}`);
    }
  }

  for (const output of outputs) await visit(output);

  for (const page of ["index.html", "code.html", "settings.html"]) {
    const entry = `apps/desktop/out/renderer/${page}`;

    if (!files.some((file) => file.path === entry)) {
      throw new Error(`Missing desktop asset: ${entry}`);
    }
  }

  return files;
}

async function buildDesktopAssets(directory) {
  const destination = await externalDirectory(directory);
  const identity = await sourceIdentity();
  await mkdir(destination);

  for (const { name, args } of [
    { name: "canvas", args: ["--dir", "packages/canvas", "build"] },
    { name: "desktop", args: ["--dir", "apps/desktop", "exec", "vite", "build"] },
  ]) {
    const result = spawnSync(process.platform === "win32" ? "pnpm.cmd" : "pnpm", args, {
      cwd: root,
      env: { ...process.env, NODE_ENV: "production" },
      stdio: "inherit",
      shell: process.platform === "win32",
    });

    if (result.error) throw result.error;

    if (result.status !== 0) {
      throw new Error(`${name} build failed. No desktop assets were exported.`);
    }
  }

  if (!isDeepStrictEqual(identity, await sourceIdentity())) {
    throw new Error("The source or build configuration changed while building desktop assets.");
  }

  for (const output of outputs) {
    await cp(join(root, output), join(destination, output), { recursive: true });
  }

  await writeFile(
    join(destination, "manifest.json"),
    `${JSON.stringify(
      {
        ...identity,
        files: await inventory(destination),
      },
      null,
      2,
    )}\n`,
  );
  term.done(`Exported desktop assets for ${identity.commit.slice(0, 10)}`, [
    ["Commit", identity.commit],
    ["Output", destination],
  ]);
}

export async function restoreDesktopAssets(directory) {
  const source = await externalDirectory(directory);

  if (!(await lstat(source)).isDirectory()) {
    throw new Error("The desktop asset bundle must be a regular directory.");
  }

  const manifest = JSON.parse(await readFile(join(source, "manifest.json"), "utf8"));
  const expected = { ...(await sourceIdentity()), files: await inventory(source) };

  if (!isDeepStrictEqual(manifest, expected)) {
    throw new Error(
      "Desktop assets do not match this commit, lockfile, VITE_ configuration or file checksums. Rebuild the bundle from this checkout.",
    );
  }

  for (const output of outputs) {
    await rm(join(root, output), { recursive: true, force: true });
    await cp(join(source, output), join(root, output), { recursive: true });
  }
}

if (import.meta.main) {
  const [command, directory, ...extra] = process.argv.slice(2);

  if (command === "--help") {
    process.stdout.write(
      "Usage: node apps/desktop/scripts/assets.mjs build <new-directory-outside-checkout>\n",
    );
  } else if (command !== "build" || directory === undefined || extra.length > 0) {
    term.fail("Usage: node apps/desktop/scripts/assets.mjs build <new-directory-outside-checkout>");
    process.exitCode = 2;
  } else {
    await buildDesktopAssets(directory).catch((error) => {
      term.fail(error.message);
      process.exitCode = 1;
    });
  }
}
