import { accessSync, constants, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";

function executableSearchDirs(env: NodeJS.ProcessEnv): string[] {
  const homeDir = env["HOME"] ?? os.homedir();

  return [
    ...new Set([
      ...(env["PATH"] ?? "").split(path.delimiter).filter((dir) => dir !== ""),
      path.join(homeDir, ".local", "bin"),
      path.join(homeDir, ".local", "share", "mise", "shims"),
      path.join(homeDir, ".bun", "bin"),
      path.join(homeDir, ".npm-global", "bin"),
      "/opt/homebrew/bin",
      "/usr/local/bin",
    ]),
  ];
}

function canExecuteFile(filePath: string): boolean {
  try {
    if (!statSync(filePath).isFile()) return false;
    accessSync(filePath, constants.X_OK);

    return true;
  } catch {
    return false;
  }
}

export function findExecutable(
  name: string,
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  if (path.isAbsolute(name)) return canExecuteFile(name) ? name : undefined;

  return executableSearchDirs(env)
    .map((dir) => path.join(dir, name))
    .find((candidate) => canExecuteFile(candidate));
}

/**
 * The environment an agent's process starts with. It is `env` with `PATH` extended by the usual
 * install folders, such as `~/.local/bin` and `/opt/homebrew/bin`, and `extra` on top.
 * `ELECTRON_RUN_AS_NODE` is removed, so an Electron app the agent starts runs as itself and not as
 * Node. A variable set to undefined in `extra` is removed too.
 */
export function agentEnv(
  env: NodeJS.ProcessEnv,
  extra: Readonly<Record<string, string | undefined>> = {},
): NodeJS.ProcessEnv {
  const merged: NodeJS.ProcessEnv = {
    ...env,
    ELECTRON_RUN_AS_NODE: undefined,
    PATH: executableSearchDirs(env).join(path.delimiter),
    ...extra,
  };

  for (const [name, value] of Object.entries(merged)) {
    if (value === undefined) delete merged[name];
  }

  return merged;
}
