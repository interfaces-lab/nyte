import { spawn } from "node:child_process";
import { once } from "node:events";
import { openSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const LOCK = join(homedir(), ".nyte-electron.lock");
const WAIT_SECONDS = 120;

/** Waits for the machine's other Electron tests and benchmarks. Close the file, or exit, to let go. */
export async function takeElectronLock(): Promise<number> {
  const file = openSync(LOCK, "a");
  const deadline = performance.now() + WAIT_SECONDS * 1000;

  while (performance.now() < deadline) {
    // WARNING: lockf spins a whole core while it waits on a descriptor, so it only ever tries once.
    const lockf = spawn("lockf", ["-s", "-t", "0", "3"], {
      stdio: ["ignore", "ignore", "inherit", file],
    });
    const [code] = await once(lockf, "exit");

    if (code === 0) return file;
    await sleep(500);
  }

  throw new Error(
    `Another Electron run held the lock for ${WAIT_SECONDS} s, so nothing was tested. \`lsof ${LOCK}\` names it. Don't run this again until it has ended.`,
  );
}
