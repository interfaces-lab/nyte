import { accessSync, constants, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Server } from "@nyte-ai/sdk/server";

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
 * What to run to start a program in a folder that mustn't choose it. A version manager's shim runs
 * what the folder it is started in names, so the server is asked for the program behind it, and for
 * the interpreter of a script.
 */
export async function findCommand(
  name: string,
  env: NodeJS.ProcessEnv,
  server: Pick<Server, "call"> | undefined,
  outside: readonly string[] = [],
): Promise<readonly string[] | undefined> {
  if (server === undefined || path.isAbsolute(name)) {
    const found = findExecutable(name, env);

    return found === undefined ? undefined : [found];
  }
  const { command } = await server.call("programs.find", {
    name,
    path: executableSearchDirs(env),
    outside: [...outside],
  });

  return command;
}

/**
 * The environment of an agent the engine starts. It keeps what the server started the engine with:
 * `NYTE_HOME`, the server's home, and the server's link to its own `nyte` first on the `PATH`
 * (`server/internal/agentenv`), so a `nyte` command the agent runs reaches that server on its build.
 * The directories where agents are usually installed come after the `PATH`'s own.
 * `ELECTRON_RUN_AS_NODE` is removed, so an Electron app the agent starts runs as itself and not as
 * Node.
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
