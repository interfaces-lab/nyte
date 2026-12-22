import { execFile } from "node:child_process";
import { rmSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import { retireServer } from "./server-process.ts";
import type { ServerCommand } from "./server-process.ts";

/** The old app's background host: a launchd job its bundle registered through SMAppService. */
export const LEGACY_HOST_LABEL = "ai.nyte.desktop.go.host";

/** Runs `launchctl` with `args`; `ok` is whether it exited 0. */
export type Launchctl = (
  args: readonly string[],
) => Promise<{ readonly ok: boolean; readonly stdout: string; readonly stderr: string }>;

const launchctl: Launchctl = (args) =>
  new Promise((resolve) => {
    execFile("/bin/launchctl", args, { timeout: 15_000 }, (error, stdout, stderr) => {
      resolve({ ok: error === null, stdout, stderr });
    });
  });

export type LegacyHost = "absent" | "stopped" | "retired";

const running = /^\tstate = running$/mu;

/**
 * Turns the old app's host off when it is running, as `launchctl` does by hand: `disable`, so
 * launchd doesn't start it again, at login either, then `bootout`, which stops it. A host that is
 * absent, or loaded but not running, is left alone. Undo it with
 * `launchctl enable gui/<uid>/ai.nyte.desktop.go.host`; opening the old app registers it again.
 */
export async function retireLegacyHost(run: Launchctl, uid: number): Promise<LegacyHost> {
  const target = `gui/${String(uid)}/${LEGACY_HOST_LABEL}`;
  const printed = await run(["print", target]);

  if (!printed.ok) return "absent";
  if (!running.test(printed.stdout)) return "stopped";

  const disabled = await run(["disable", target]);

  if (!disabled.ok) {
    throw new Error(`launchctl disable ${target} failed: ${disabled.stderr.trim()}`);
  }

  const booted = await run(["bootout", target]);
  const after = await run(["print", target]);

  if (after.ok && running.test(after.stdout)) {
    throw new Error(`launchctl bootout ${target} left it running: ${booted.stderr.trim()}`);
  }

  return "retired";
}

/** Turns off what earlier versions left to start a server without the app. */
export async function retireOldInstalls(command: Promise<ServerCommand>): Promise<void> {
  const { uid, homedir } = userInfo();

  try {
    rmSync(join(homedir, "Library/LaunchAgents/ai.nyte.server.plist"), { force: true });
    if ((await retireLegacyHost(launchctl, uid)) !== "retired") return;
    console.info(
      `Turned off the old Nyte app's host. To undo it: launchctl enable gui/${String(uid)}/${LEGACY_HOST_LABEL}`,
    );
    await retireServer(await command);
  } catch (cause) {
    console.error("Couldn't turn off what an older Nyte left running", cause);
  }
}
