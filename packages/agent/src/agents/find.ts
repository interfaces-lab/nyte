import { execFile } from "node:child_process";
import { accessSync, constants, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const VERSION_TIMEOUT_MS = 10_000;

function searched(env: NodeJS.ProcessEnv): string[] {
  const home = env["HOME"] ?? os.homedir();
  const folders = (env["PATH"] ?? "").split(path.delimiter).filter((folder) => folder !== "");

  for (const extra of [
    path.join(home, ".local", "bin"),
    path.join(home, ".local", "share", "mise", "shims"),
    path.join(home, ".bun", "bin"),
    path.join(home, ".npm-global", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
  ]) {
    if (!folders.includes(extra)) folders.push(extra);
  }

  return folders;
}

function runnable(candidate: string): boolean {
  try {
    if (!statSync(candidate).isFile()) return false;
    accessSync(candidate, constants.X_OK);

    return true;
  } catch {
    return false;
  }
}

/**
 * The path of the executable `name`, from PATH and the usual install folders, if it is there. A
 * name that is an absolute path is that file, when it can be run.
 */
export function findExecutable(
  name: string,
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  if (path.isAbsolute(name)) return runnable(name) ? name : undefined;

  return searched(env)
    .map((folder) => path.join(folder, name))
    .find((candidate) => runnable(candidate));
}

/**
 * The environment an agent runs in: the worker's own, with the folders `findExecutable` looks in
 * on PATH, so an agent that starts a tool finds it, and `extra` over it. A variable given as
 * undefined is left out.
 */
export function agentEnv(
  env: NodeJS.ProcessEnv,
  extra: Readonly<Record<string, string | undefined>> = {},
): NodeJS.ProcessEnv {
  const merged: NodeJS.ProcessEnv = { ...env, PATH: searched(env).join(path.delimiter), ...extra };

  for (const [name, value] of Object.entries(merged)) {
    if (value === undefined) delete merged[name];
  }

  return merged;
}

/** Runs a command to its end and resolves with what it wrote, or rejects with why it failed. */
export function runCommand(
  command: string,
  args: readonly string[],
  options: {
    readonly env?: NodeJS.ProcessEnv;
    readonly signal?: AbortSignal;
    readonly cwd?: string;
  } = {},
): Promise<{ readonly stdout: string; readonly stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      [...args],
      {
        env: options.env,
        cwd: options.cwd,
        signal: options.signal,
        timeout: VERSION_TIMEOUT_MS,
        maxBuffer: 8 * 1024 * 1024,
      },
      (error, stdout, stderr) => {
        if (error === null) resolve({ stdout, stderr });
        else {
          reject(
            new Error(`${command} ${args.join(" ")} failed: ${stderr.trim() || error.message}`),
          );
        }
      },
    );
  });
}

/**
 * The tag every process of one agent session carries in `NYTE_TREE`, under the worker's own, so
 * the server can end what the agent started when the run is stopped.
 */
export function treeTag(session: string, env: NodeJS.ProcessEnv = process.env): string {
  const parent = env["NYTE_TREE"]?.trim();

  return parent === undefined || parent === "" ? `nyte-agent/${session}` : `${parent}/${session}`;
}
