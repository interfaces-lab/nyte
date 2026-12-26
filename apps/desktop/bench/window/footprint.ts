import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execute = promisify(execFile);

const LIMIT_MS = 30_000;

/**
 * What macOS's `footprint` prints of a process, or null when it fails. It throws when `footprint`
 * doesn't answer: with Developer mode off, macOS holds it until the owner types a password into a
 * dialog, and the benchmark holds the machine's locks for as long.
 */
export async function askFootprint(
  pid: number,
  flags: readonly string[] = [],
  limitMs = LIMIT_MS,
): Promise<string | null> {
  const asked = execute("footprint", [...flags, "-f", "bytes", "-p", String(pid)], {
    maxBuffer: 8 * 1024 * 1024,
  });
  const late = Promise.withResolvers<never>();
  const timer = setTimeout(() => {
    asked.child.kill("SIGKILL");
    late.reject(
      new Error(
        `\`footprint\` didn't read process ${String(pid)} within ${String(limitMs / 1000)} s, so it was stopped and no memory was measured. macOS may be waiting for a password in a dialog: \`sudo DevToolsSecurity -enable\` turns on Developer mode, which asks for none. Then run the benchmark again.`,
      ),
    );
  }, limitMs);

  try {
    return await Promise.race([
      asked.then(
        ({ stdout }) => stdout,
        () => (asked.child.killed ? late.promise : null),
      ),
      late.promise,
    ]);
  } finally {
    clearTimeout(timer);
  }
}
