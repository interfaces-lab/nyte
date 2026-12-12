import { execFile } from "node:child_process";
import {
  appendFile,
  chmod,
  copyFile,
  mkdir,
  readFile,
  readdir,
  readlink,
  rename,
  rm,
  stat,
  symlink,
} from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import process from "node:process";
import { promisify } from "node:util";
import { compareVersions } from "../../shared/versions.ts";

const execute = promisify(execFile);

const STAGED = [
  "nyte-tui",
  "nyte-agent.cjs",
  "codemode-worker.cjs",
  "quickjs.wasm",
  "nyte",
] as const;

function commandLink(nyteHome: string): string {
  return join(nyteHome, "bin", "nyte");
}

type PathChange =
  | { readonly kind: "found" }
  | { readonly kind: "shadowed"; readonly path: string }
  | { readonly kind: "present"; readonly file: string }
  | { readonly kind: "added"; readonly file: string }
  | { readonly kind: "manual"; readonly line: string };

export async function stageCli(options: {
  readonly resources: string;
  readonly stages: string;
}): Promise<string> {
  const version = (await readFile(join(options.resources, "nyte.version"), "utf8")).trim();
  const directory = join(options.stages, `${version}-${process.arch}`.replaceAll(/[^\w.-]/gu, "-"));
  const staged = join(directory, "nyte");

  if ((await stat(staged).catch(() => undefined))?.isFile() === true) return staged;
  await mkdir(directory, { recursive: true });

  for (const name of STAGED) {
    const target = join(directory, name);
    const temporary = `${target}.tmp`;

    try {
      await copyFile(join(options.resources, name), temporary);
      await chmod(temporary, 0o755);
      await rename(temporary, target);
    } catch (cause) {
      await rm(temporary, { force: true });

      throw cause;
    }
  }

  return staged;
}

/** Points `~/.nyte/bin/nyte` at this app's CLI when it already runs one of the app's, or when it runs an older nyte than the app's, so the newest nyte wins. A missing command stays missing until the user installs it. */
export async function adoptStagedCli(
  nyteHome: string,
  staged: string,
  version: string,
): Promise<void> {
  const current = dirname(staged);
  const stages = dirname(current);
  const link = commandLink(nyteHome);
  const linked = await readlink(link).catch(() => undefined);

  if (linked?.startsWith(`${stages}/`) === true || (await runsOlderCli(link, version))) {
    await linkCli(nyteHome, staged);
  }

  for (const entry of await readdir(stages)) {
    if (join(stages, entry) !== current) {
      await rm(join(stages, entry), { recursive: true, force: true });
    }
  }
}

async function runsOlderCli(path: string, version: string): Promise<boolean> {
  const ran = await execute(path, ["--version"], { timeout: 10_000 }).catch(() => undefined);

  return ran !== undefined && (compareVersions(ran.stdout.trim(), version) ?? 0) < 0;
}

export async function installCli(
  home: string,
  nyteHome: string,
  staged: string,
  shell: string | undefined,
): Promise<string> {
  await linkCli(nyteHome, staged);
  const link = commandLink(nyteHome);
  const change = await addToPath(home, link, shell);

  switch (change.kind) {
    case "found":
      return `${link} runs this app's nyte, and your shell already finds it on your PATH.`;
    case "shadowed":
      return `${link} runs this app's nyte, but your shell runs ${change.path} first. Remove that one, or put ${dirname(link)} before it on your PATH.`;
    case "present":
      return `${link} runs this app's nyte, and ${change.file} puts it on your PATH.`;
    case "added":
      return `${link} runs this app's nyte. Nyte put it on your PATH in ${change.file}; open a new terminal to use it.`;
    case "manual":
      return `${link} runs this app's nyte. To put it on your PATH, add this line to your shell's startup file:\n\n${change.line}`;
    default: {
      const _exhaustive: never = change;

      return _exhaustive;
    }
  }
}

async function linkCli(nyteHome: string, staged: string): Promise<void> {
  const link = commandLink(nyteHome);

  if ((await readlink(link).catch(() => undefined)) === staged) return;
  await mkdir(dirname(link), { recursive: true });
  const temporary = `${link}.${String(process.pid)}.tmp`;
  await rm(temporary, { force: true });
  await symlink(staged, temporary);
  await rename(temporary, link);
}

async function addToPath(
  home: string,
  link: string,
  shell: string | undefined,
): Promise<PathChange> {
  const found = shell === undefined ? undefined : await findShellCommand(shell);

  if (found === link) return { kind: "found" };

  if (found?.startsWith("/") === true) return { kind: "shadowed", path: found };
  const directory = dirname(link);
  const name = basename(shell ?? "sh");
  const line = name === "fish" ? `fish_add_path ${directory}` : `export PATH="${directory}:$PATH"`;

  const candidates =
    name === "fish"
      ? [".config/fish/config.fish"]
      : name === "zsh"
        ? [".zshrc", ".zshenv"]
        : name === "bash"
          ? [".bashrc", ".bash_profile", ".profile"]
          : [".profile"];

  for (const candidate of candidates) {
    const file = join(home, candidate);
    const text = await readFile(file, "utf8").catch(() => undefined);

    if (text === undefined) continue;

    if (text.split("\n").includes(line)) return { kind: "present", file };
    await appendFile(file, `\n# nyte\n${line}\n`);

    return { kind: "added", file };
  }

  return { kind: "manual", line };
}

// WARNING: an app opened from the Dock doesn't inherit the PATH a login shell's rc files build.
async function findShellCommand(shell: string): Promise<string | undefined> {
  const ran = await execute(shell, ["-ilc", "command -v nyte"], { timeout: 10_000 }).catch(
    () => undefined,
  );

  return ran?.stdout.trim().split("\n").at(-1);
}
