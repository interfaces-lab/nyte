import { execFile } from "node:child_process";
import {
  appendFile,
  chmod,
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
import {
  cloneTree,
  heldTemporary,
  removeLeftovers,
  removeWhole,
  temporaryBeside,
} from "./clone.ts";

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

/**
 * Reads the version of the `nyte` bundled in the app's `resources` folder, from its `nyte.version`
 * file. It can differ from the app's own version.
 */
export async function bundledVersion(resources: string): Promise<string> {
  return (await readFile(join(resources, "nyte.version"), "utf8")).trim();
}

/** Returns the path, under `stages`, of the staged `nyte` for `version` and this machine's architecture. */
export function stagedNyte(stages: string, version: string): string {
  return join(stages, `${version}-${process.arch}`.replaceAll(/[^\w.-]/gu, "-"), "nyte");
}

/**
 * Copies the bundle's `nyte`, and the engine files it runs beside, into a folder of its own under
 * `stages`, and resolves to the staged `nyte`. The server and the login agent run from that copy,
 * so replacing the app's bundle never pulls files out from under a running server. Each version is
 * staged once. An existing stage is never written again, because a server may be running from it.
 * On macOS the files are clones, which take no disk until an update replaces the bundle.
 */
export async function stageCli(options: {
  readonly resources: string;
  readonly stages: string;
}): Promise<string> {
  const version = await bundledVersion(options.resources);
  const staged = stagedNyte(options.stages, version);
  const directory = dirname(staged);

  if ((await stat(staged).catch(() => undefined))?.isFile() === true) return staged;
  await mkdir(directory, { recursive: true });
  await removeLeftovers(directory);

  for (const name of STAGED) {
    const target = join(directory, name);
    const temporary = temporaryBeside(target);

    try {
      await cloneTree(join(options.resources, name), temporary);
      await chmod(temporary, 0o755);
      await rename(temporary, target);
    } catch (cause) {
      await rm(temporary, { force: true });

      throw cause;
    }
  }

  return staged;
}

/**
 * Tidies the staged CLIs once the app knows which server runs.
 *
 * `~/.nyte/bin/nyte` is pointed at `staged` when it runs an older `nyte` than `version`, or when it
 * already points at one of the app's stages. It is never moved off a newer `nyte`, so launching
 * an older copy of the app doesn't take the command back. A missing command stays missing until the
 * user installs it.
 *
 * Then every stage is removed except this app's, the one `~/.nyte/bin/nyte` points at, and those of
 * the `nyte` paths in `keep`, such as the running server's and the login agent's. A stage goes with
 * the runtime in it.
 */
export async function adoptStagedCli(
  nyteHome: string,
  staged: string,
  version: string,
  keep: readonly string[],
): Promise<void> {
  const stages = dirname(dirname(staged));
  const link = commandLink(nyteHome);
  const linked = await readlink(link).catch(() => undefined);
  const linkedVersion = await nyteVersion(link);
  const order = (linkedVersion === undefined ? null : compareVersions(linkedVersion, version)) ?? 0;
  const ours = linked?.startsWith(`${stages}/`) === true;

  if (order < 0 || (ours && order === 0)) await linkCli(nyteHome, staged);

  const relinked = await readlink(link).catch(() => undefined);
  const kept = new Set(
    [staged, ...keep, ...(relinked === undefined ? [] : [relinked])].map((nyte) => dirname(nyte)),
  );

  for (const entry of await readdir(stages)) {
    if (!kept.has(join(stages, entry)) && !heldTemporary(entry)) {
      await removeWhole(join(stages, entry));
    }
  }
}

/**
 * Runs `path --version` and resolves to what it prints. Resolves to `undefined` when it can't be
 * run, prints nothing, or takes longer than ten seconds.
 */
export async function nyteVersion(path: string): Promise<string | undefined> {
  const ran = await execute(path, ["--version"], { timeout: 10_000 }).catch(() => undefined);
  const version = ran?.stdout.trim();

  return version === "" ? undefined : version;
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
