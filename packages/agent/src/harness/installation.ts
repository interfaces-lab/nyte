import { execFile } from "node:child_process";
import { existsSync, lstatSync, readlinkSync, realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { findExecutable } from "../agents/find.ts";
import { nonEmpty, parseJson, record, records } from "../read.ts";
import { readFileText } from "./harness.ts";

const TOOL_TIMEOUT_MS = 30_000;
const FETCH_TIMEOUT_MS = 4000;
const MAX_OUTPUT_BYTES = 1024 * 1024;
const VERSION = /\d+\.\d+\.\d+/u;

/** An agent's command, and where its own installer keeps it. */
export interface AgentCli {
  readonly command: string;
  readonly npmPackage: string;
  readonly native: {
    owns(file: string): boolean;
    env?(file: string): NodeJS.ProcessEnv;
    releases(env: NodeJS.ProcessEnv): string;
  };
}

export interface Installation {
  /** What updates it, as a person would type it. */
  readonly command: string;
  /** Absent when only the owner can run it, as with `sudo`. */
  readonly run?: {
    readonly file: string;
    readonly args: readonly string[];
    readonly env: NodeJS.ProcessEnv;
  };
  /** The version its own installer would install, which can lag what others offer. */
  latest(signal: AbortSignal): Promise<string | undefined>;
}

export function runTool(
  file: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
  options: { readonly signal?: AbortSignal; readonly timeout?: number },
): Promise<{ readonly stdout: string; readonly error?: string }> {
  return new Promise((resolve) => {
    const child = execFile(
      file,
      [...args],
      {
        cwd: env["HOME"],
        env,
        timeout: TOOL_TIMEOUT_MS,
        maxBuffer: MAX_OUTPUT_BYTES,
        ...options,
      },
      (error, stdout, stderr) =>
        resolve(
          error === null
            ? { stdout }
            : { stdout, error: nonEmpty(stderr.trim().split("\n").at(-1)) ?? error.message },
        ),
    );

    child.stdin?.end();
  });
}

export async function readVersion(
  file: string,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
): Promise<string | undefined> {
  return VERSION.exec((await runTool(file, ["--version"], env, { signal })).stdout)?.[0];
}

async function fetchLatest(url: string, signal: AbortSignal): Promise<string | undefined> {
  try {
    const response = await fetch(url, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(FETCH_TIMEOUT_MS)]),
    });
    const body = await response.text();
    const release = parseJson(body);

    return response.ok
      ? VERSION.exec(nonEmpty(release?.["version"] ?? release?.["tag_name"]) ?? body)?.[0]
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Finds what updates the agent at `launcher`: its installer is told from the path, because running
 * another one would leave a second copy and the old one in use. Answers with nothing for a copy to
 * leave alone, such as a version the owner pinned in mise or one from an installer Nyte doesn't know.
 * Adapted from T3 Code; see `THIRD-PARTY-NOTICES.md`.
 */
export async function findInstallation(
  cli: AgentCli,
  launcher: string,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
): Promise<Installation | undefined> {
  const file = realpathSync(launcher);
  const { npmPackage, native } = cli;
  const npmLatest = (lookup: AbortSignal): Promise<string | undefined> =>
    fetchLatest(`https://registry.npmjs.org/${encodeURIComponent(npmPackage)}/latest`, lookup);

  if (path.basename(file) === "mise" || /\/mise\/installs\/(?!node\/)/u.test(file)) {
    return miseInstallation(cli, launcher, file, env, signal);
  }
  if (file.startsWith("/nix/store/")) return undefined;
  const port = await findMacPort(file, env, signal);

  if (port !== undefined) return { command: `sudo port upgrade ${port}`, latest: npmLatest };
  if (native.owns(file)) {
    return {
      command: `${cli.command} update`,
      run: { file: launcher, args: ["update"], env: { ...env, ...native.env?.(file) } },
      latest: (lookup) => fetchLatest(native.releases(env), lookup),
    };
  }
  const bun = /^(.*\/\.bun)\//u.exec(file)?.[1];

  if (bun !== undefined) {
    return packageManager(
      "bun",
      ["add", "-g", `${npmPackage}@latest`],
      { ...env, BUN_INSTALL: bun },
      npmLatest,
    );
  }
  if (/\/(?:\.local\/share|Library)\/pnpm\/|\/pnpm\/global\//u.test(file)) {
    return packageManager(
      "pnpm",
      ["add", "-g", `--allow-build=${npmPackage}`, `${npmPackage}@latest`],
      env,
      (lookup) =>
        findOutdated(
          "pnpm",
          ["--reporter=silent", "--format", "json"],
          npmPackage,
          file,
          env,
          lookup,
        ),
    );
  }
  const [npmPrefix = "", inPackage] = file.split(`/lib/node_modules/${npmPackage}/`);

  if (inPackage !== undefined) {
    const prefix = ["--prefix", npmPrefix];

    return packageManager(
      "npm",
      ["install", "-g", ...prefix, `--allow-scripts=${npmPackage}`, `${npmPackage}@latest`],
      env,
      (lookup) => findOutdated("npm", [...prefix, "--json"], npmPackage, file, env, lookup),
    );
  }

  return homebrewInstallation(file, env);
}

async function miseInstallation(
  cli: AgentCli,
  launcher: string,
  file: string,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
): Promise<Installation | undefined> {
  const mise = findExecutable("mise", env);

  if (mise === undefined) return undefined;
  const shim = path.basename(file) === "mise";
  // WARNING: \`mise upgrade\` deletes the old version, so a launcher that names one would be left dangling.
  const follows =
    shim ||
    launcher.includes("/latest/") ||
    (lstatSync(launcher).isSymbolicLink() && readlinkSync(launcher).includes("/latest/"));
  const runs = shim
    ? realpathSync((await runTool(mise, ["which", cli.command], env, { signal })).stdout.trim())
    : file;
  const listed = await runTool(mise, ["ls", "--json", "--installed"], env, { signal });
  const tool = Object.entries(parseJson(listed.stdout) ?? {}).find(
    ([name, installs]) =>
      name !== "node" &&
      records(installs).some(
        (install) =>
          install["active"] === true &&
          install["requested_version"] === "latest" &&
          runs.startsWith(`${realpathSync(String(install["install_path"]))}/`),
      ),
  )?.[0];

  if (!follows || tool === undefined) return undefined;

  return {
    command: `mise upgrade ${tool}`,
    run: { file: mise, args: ["upgrade", tool], env },
    latest: async (lookup) =>
      VERSION.exec((await runTool(mise, ["latest", tool], env, { signal: lookup })).stdout)?.[0],
  };
}

async function findMacPort(
  file: string,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
): Promise<string | undefined> {
  let folder = path.dirname(file);

  while (!existsSync(path.join(folder, "bin", "port"))) {
    if (folder === path.dirname(folder)) return undefined;
    folder = path.dirname(folder);
  }
  const port = path.join(folder, "bin", "port");
  const { stdout } = await runTool(port, ["provides", file], env, { signal });

  return /\bis provided by: ([\w.+-]+)/u.exec(stdout)?.[1];
}

function packageManager(
  name: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
  latest: Installation["latest"],
): Installation {
  const file = findExecutable(name, env);

  return {
    command: [name, ...args.filter((arg) => !arg.startsWith("--allow-"))].join(" "),
    ...(file === undefined ? {} : { run: { file, args, env } }),
    latest,
  };
}

async function findOutdated(
  manager: string,
  args: readonly string[],
  npmPackage: string,
  file: string,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
): Promise<string | undefined> {
  const { stdout } = await runTool(manager, ["outdated", "-g", ...args, npmPackage], env, {
    signal,
  });
  const outdated = parseJson(stdout.trim() === "" ? "{}" : stdout);

  if (outdated === undefined || "error" in outdated) return undefined;
  const entry = record(outdated[npmPackage]) ?? records(outdated[npmPackage])[0];

  return entry === undefined ? readVersion(file, env, signal) : nonEmpty(entry["latest"]);
}

function homebrewInstallation(file: string, env: NodeJS.ProcessEnv): Installation | undefined {
  const [, prefix, folder, name] = /^(.*)\/(Cellar|Caskroom)\/([^/]+)\//u.exec(file) ?? [];

  if (prefix === undefined || name === undefined) return undefined;
  const brew = path.join(prefix, "bin", "brew");
  const kind = folder === "Cellar" ? "--formula" : "--cask";

  return {
    command: `brew upgrade ${kind} ${name}`,
    run: { file: brew, args: ["upgrade", kind, name], env },
    async latest(signal) {
      const { stdout } = await runTool(brew, ["info", "--json=v2", kind, name], env, { signal });
      const info = parseJson(stdout);
      const version =
        records(info?.["casks"])[0]?.["version"] ??
        record(records(info?.["formulae"])[0]?.["versions"])?.["stable"];

      return VERSION.exec(nonEmpty(version) ?? "")?.[0];
    },
  };
}

export const CLAUDE_CLI: AgentCli = {
  command: "claude",
  npmPackage: "@anthropic-ai/claude-code",
  native: {
    owns: (file) => file.includes("/claude/versions/"),
    releases(env) {
      const folder = env["CLAUDE_CONFIG_DIR"] ?? path.join(env["HOME"] ?? os.homedir(), ".claude");
      const settings = parseJson(readFileText(path.join(folder, "settings.json")) ?? "");
      const channel = nonEmpty(settings?.["autoUpdatesChannel"]) ?? "latest";

      return `https://downloads.claude.ai/claude-code-releases/${channel}`;
    },
  },
};

const CODEX_HOME = /^(.+)\/packages\/standalone\//u;

export const CODEX_CLI: AgentCli = {
  command: "codex",
  npmPackage: "@openai/codex",
  native: {
    owns: (file) => CODEX_HOME.test(file),
    env: (file) => ({ CODEX_HOME: CODEX_HOME.exec(file)?.[1] }),
    releases: () => "https://releases.openai.com/codex/channels/latest",
  },
};
