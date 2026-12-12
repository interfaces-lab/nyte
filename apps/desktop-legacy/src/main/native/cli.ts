import { execFile } from "node:child_process";
import {
  appendFile,
  chmod,
  copyFile,
  mkdir,
  open,
  readFile,
  readdir,
  readlink,
  rename,
  rm,
  stat,
  symlink,
} from "node:fs/promises";
import { userInfo } from "node:os";
import { basename, dirname, join } from "node:path";
import process from "node:process";
import { promisify } from "node:util";
import type { BundledCli } from "@nyte-ai/app/contract/bridge.ts";

const execute = promisify(execFile);

const MACH_O_CPUS = new Map([
  [0x01_00_00_0c, "arm64"],
  [0x01_00_00_07, "x64"],
]);

const ELF_MACHINES = new Map([
  [183, "arm64"],
  [62, "x64"],
]);

function commandLink(home: string): string {
  return join(home, ".nyte", "bin", "nyte");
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
  const version = (
    await readFile(join(options.resources, "nyte.version"), "utf8").catch(() =>
      readFile(join(options.resources, "nyte-tui.version"), "utf8"),
    )
  ).trim();
  const directory = join(options.stages, `${version}-${process.arch}`.replaceAll(/[^\w.-]/gu, "-"));
  const staged = join(directory, "nyte");

  if ((await stat(staged).catch(() => undefined))?.isFile() === true) return staged;
  await mkdir(directory, { recursive: true });

  for (const [name, mode, required] of [
    ["nyte-tui", 0o755, false],
    ["nyte-agent.cjs", 0o644, false],
    ["nyte", 0o755, true],
  ] as const) {
    const target = join(directory, name);
    const temporary = `${target}.tmp`;

    try {
      await copyFile(join(options.resources, name), temporary);
      await chmod(temporary, mode);
      await rename(temporary, target);
    } catch (cause) {
      await rm(temporary, { force: true });

      if (!required && cause instanceof Error && "code" in cause && cause.code === "ENOENT") {
        continue;
      }

      throw cause;
    }
  }

  return staged;
}

export async function inspectBundledCli(options: {
  readonly resources: string;
  readonly packaged: boolean;
  readonly appVersion: string;
}): Promise<BundledCli> {
  if (!options.packaged) {
    return { kind: "unavailable", problem: "Development builds don't include the CLI." };
  }

  if (process.platform === "win32") {
    return { kind: "unavailable", problem: "Nyte for Windows doesn't include the CLI." };
  }
  const path = join(options.resources, "nyte");

  const file = await stat(path).catch((cause: unknown) => {
    if (cause instanceof Error && "code" in cause && cause.code === "ENOENT") return undefined;

    throw cause;
  });

  if (file?.isFile() !== true) {
    return { kind: "unavailable", problem: `${path} is missing. Reinstall Nyte to restore it.` };
  }
  const architecture = await nativeArchitecture(path);

  if (architecture === undefined) {
    return {
      kind: "unavailable",
      problem: `${path} isn't a native executable. Reinstall Nyte to restore it.`,
    };
  }

  if (architecture !== process.arch) {
    return {
      kind: "unavailable",
      problem: `The included CLI is built for ${architecture}, but Nyte runs as ${process.arch}. Reinstall Nyte.`,
    };
  }

  const version = await readCliVersion(path);

  if (version instanceof Error) {
    return { kind: "unavailable", problem: `The included CLI doesn't run: ${version.message}` };
  }

  if (version !== options.appVersion) {
    return {
      kind: "unavailable",
      problem: `The included CLI is ${version}, but Nyte is ${options.appVersion}. Reinstall Nyte to match them.`,
    };
  }
  const signature = await codeSignature(path);

  if (signature instanceof Error) {
    return {
      kind: "unavailable",
      problem: `The included CLI's signature isn't valid: ${signature.message}`,
    };
  }

  return { kind: "ready", version, path, architecture, signature };
}

async function nativeArchitecture(path: string): Promise<string | undefined> {
  const file = await open(path);
  const buffer = Buffer.alloc(20);

  try {
    await file.read(buffer, 0, 20, 0);
  } finally {
    await file.close();
  }

  if (buffer.readUInt32BE(0) === 0xcf_fa_ed_fe) return MACH_O_CPUS.get(buffer.readUInt32LE(4));

  if (buffer.readUInt32BE(0) === 0x7f_45_4c_46 && buffer[5] === 1) {
    return ELF_MACHINES.get(buffer.readUInt16LE(18));
  }

  return undefined;
}

async function codeSignature(path: string): Promise<string | Error> {
  if (process.platform !== "darwin") return "Not signed";

  const verified = await execute("codesign", ["--verify", "--strict", path]).catch(
    (cause: unknown) => new Error(failure(cause)),
  );

  if (verified instanceof Error) return verified;
  const described = await execute("codesign", ["--display", "--verbose=2", path]);
  const lines = described.stderr.split("\n");
  const authority = lines.find((line) => line.startsWith("Authority="));

  if (authority !== undefined) return authority.slice("Authority=".length);

  return lines.includes("Signature=adhoc") ? "Ad hoc" : "Signed";
}

function failure(cause: unknown): string {
  const message = cause instanceof Error ? cause.message : String(cause);
  const stderr = message.split("\n").slice(1).join(" ").trim();

  return stderr === "" ? message : stderr;
}

/** Points `~/.nyte/bin/nyte` at this app's CLI when it already runs one of the app's, or when it runs an older nyte than the app's, so the newest nyte wins. A missing command stays missing until the user installs it. */
export async function adoptStagedCli(home: string, staged: string, version: string): Promise<void> {
  const current = dirname(staged);
  const stages = dirname(current);
  const link = commandLink(home);
  const linked = await readlink(link).catch(() => undefined);

  if (linked?.startsWith(`${stages}/`) === true || (await runsOlderCli(link, version))) {
    await linkCli(home, staged);
  }

  for (const entry of await readdir(stages)) {
    if (join(stages, entry) !== current) {
      await rm(join(stages, entry), { recursive: true, force: true });
    }
  }
}

async function readCliVersion(path: string): Promise<string | Error> {
  const run = (argument: string) =>
    execute(path, [argument], { timeout: 10_000 }).catch(
      (cause: unknown) => new Error(failure(cause)),
    );

  const first = await run("version");

  if (!(first instanceof Error) && first.stdout.trim() !== "") return first.stdout.trim();
  const second = await run("--version");

  return second instanceof Error ? second : second.stdout.trim();
}

const SEMVER =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z.-]+)?$/u;

function compareVersions(left: string, right: string): number | null {
  const next = SEMVER.exec(left.trim());
  const now = SEMVER.exec(right.trim());

  if (next === null || now === null) return null;

  for (const index of [1, 2, 3]) {
    const order = Number(next[index]) - Number(now[index]);

    if (order !== 0) return order;
  }

  if (next[4] === undefined || now[4] === undefined) {
    return (next[4] === undefined ? 1 : 0) - (now[4] === undefined ? 1 : 0);
  }

  const lefts = next[4].split(".");
  const rights = now[4].split(".");

  for (let index = 0; index < Math.min(lefts.length, rights.length); index++) {
    const a = lefts[index] ?? "";
    const b = rights[index] ?? "";
    const aNum = /^\d+$/u.test(a);
    const bNum = /^\d+$/u.test(b);
    const order =
      aNum && bNum
        ? Number(a) - Number(b)
        : aNum !== bNum
          ? aNum
            ? -1
            : 1
          : a < b
            ? -1
            : a > b
              ? 1
              : 0;

    if (order !== 0) return order;
  }

  return lefts.length - rights.length;
}

async function runsOlderCli(path: string, version: string): Promise<boolean> {
  const current = await readCliVersion(path);

  return !(current instanceof Error) && (compareVersions(current, version) ?? 0) < 0;
}

export async function installCli(
  home: string,
  staged: string,
  shell: string | undefined,
): Promise<string> {
  await linkCli(home, staged);
  const link = commandLink(home);
  const change = await addToPath(home, shell);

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

async function linkCli(home: string, staged: string): Promise<void> {
  const link = commandLink(home);

  if ((await readlink(link).catch(() => undefined)) === staged) return;
  await mkdir(dirname(link), { recursive: true });
  const temporary = `${link}.${String(process.pid)}.tmp`;
  await rm(temporary, { force: true });
  await symlink(staged, temporary);
  await rename(temporary, link);
}

async function addToPath(home: string, shell: string | undefined): Promise<PathChange> {
  const link = commandLink(home);
  let resolvedShell = shell?.trim();

  if (!resolvedShell) {
    try {
      resolvedShell = userInfo().shell?.trim() ?? undefined;
    } catch {
      resolvedShell = undefined;
    }
  }

  resolvedShell ||= process.platform === "darwin" ? "/bin/zsh" : "/bin/sh";
  const found = await findShellCommand(resolvedShell, home);

  if (found === link) return { kind: "found" };

  if (found?.startsWith("/") === true) return { kind: "shadowed", path: found };
  const directory = dirname(link);
  const name = basename(resolvedShell);
  const line = name === "fish" ? `fish_add_path ${directory}` : `export PATH="${directory}:$PATH"`;

  const candidates: readonly [string, ...string[]] =
    name === "fish"
      ? [".config/fish/config.fish"]
      : name === "zsh"
        ? [".zshrc", ".zshenv"]
        : name === "bash"
          ? process.platform === "darwin"
            ? [".bash_profile", ".bashrc", ".profile"]
            : [".bashrc", ".bash_profile", ".profile"]
          : [".profile"];

  let target: { readonly file: string; readonly text: string } | undefined;

  for (const candidate of candidates) {
    const file = join(home, candidate);
    const text = await readFile(file, "utf8").catch(() => undefined);

    if (text === undefined) continue;

    if (text.split(/\r?\n/u).includes(line)) return { kind: "present", file };
    target = { file, text };
    break;
  }

  if (target === undefined && (name === "zsh" || name === "fish" || name === "bash")) {
    target = { file: join(home, candidates[0]), text: "" };
  }

  if (target === undefined) return { kind: "manual", line };
  const prefix = target.text === "" ? "" : target.text.endsWith("\n") ? "\n" : "\n\n";
  await mkdir(dirname(target.file), { recursive: true });
  await appendFile(target.file, `${prefix}# nyte\n${line}\n`);

  return { kind: "added", file: target.file };
}

// WARNING: an app opened from the Dock doesn't inherit the PATH a login shell's rc files build.
async function findShellCommand(shell: string, home: string): Promise<string | undefined> {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    HOME: home,
    PATH: "/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin",
  };

  if (home !== process.env["HOME"]) delete env["ZDOTDIR"];

  for (const flags of ["-ilc", "-lc"] as const) {
    const ran = await execute(shell, [flags, "command -v nyte"], {
      timeout: 10_000,
      env,
    }).catch(() => undefined);

    const found = ran?.stdout.trim().split(/\r?\n/u).at(-1)?.trim();

    if (found !== undefined && found !== "") return found;
  }

  return undefined;
}
