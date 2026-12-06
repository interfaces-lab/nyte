import type { AuthContext } from "./types.ts";

const COMMAND_TIMEOUT_MS = 15_000;

/**
 * Default auth context: env vars from `process.env` (undefined in browsers),
 * file existence via node:fs (always false in browsers), and commands through
 * `sh -c` with a 15-second limit.
 */
export function defaultProviderAuthContext(): AuthContext {
  return {
    async env(name: string): Promise<string | undefined> {
      if (typeof process === "undefined") return undefined;
      const value = process.env[name];

      return value !== undefined && value.trim().length > 0 ? value : undefined;
    },

    async fileExists(path: string): Promise<boolean> {
      try {
        const resolved = path.startsWith("~")
          ? process.getBuiltinModule("node:os").homedir() + path.slice(1)
          : path;

        await process.getBuiltinModule("node:fs/promises").access(resolved);

        return true;
      } catch {
        return false;
      }
    },

    run(command: string, signal: AbortSignal): Promise<string> {
      const { execFile } = process.getBuiltinModule("node:child_process");

      return new Promise((resolve, reject) => {
        execFile(
          "sh",
          ["-c", command],
          { signal, timeout: COMMAND_TIMEOUT_MS, encoding: "utf8" },
          (error, stdout) => (error === null ? resolve(stdout) : reject(error)),
        );
      });
    },
  };
}
