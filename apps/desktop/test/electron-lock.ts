import { spawn } from "node:child_process";
import { once } from "node:events";
import { openSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const LOCK = join(homedir(), ".nyte-electron.lock");
const WAIT_SECONDS = 600;

/** Waits for the machine's other Electron tests and benchmarks. Close the file, or exit, to let go. */
export async function takeElectronLock(): Promise<number> {
  const file = openSync(LOCK, "a");
  const lockf = spawn("lockf", ["-s", "-t", String(WAIT_SECONDS), "3"], {
    stdio: ["ignore", "ignore", "inherit", file],
  });
  const waiting = setTimeout(() => {
    console.warn(`Waiting for another Electron run to end. \`lsof ${LOCK}\` names it.`);
  }, 3000);
  const [code] = await once(lockf, "exit");

  clearTimeout(waiting);
  if (code !== 0) throw new Error(`Electron was busy for ${WAIT_SECONDS} s. See \`lsof ${LOCK}\`.`);

  return file;
}
