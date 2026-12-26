import { execFile } from "node:child_process";
import { rmSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import { retireServer } from "./server-process.ts";
import type { ServerCommand } from "./server-process.ts";

export const LEGACY_HOST_LABEL = "ai.nyte.desktop.go.host";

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

/**
 * Turns off what earlier versions left to start a server without the app. Resolves to true when
 * that was a host, which held the server's socket until now.
 */
export async function retireOldInstalls(command: Promise<ServerCommand>): Promise<boolean> {
  const { uid, homedir } = userInfo();

  try {
    rmSync(join(homedir, "Library/LaunchAgents/ai.nyte.server.plist"), { force: true });
    if ((await retireLegacyHost(launchctl, uid)) !== "retired") return false;
    console.info(
      `Turned off the old Nyte app's host. To undo it: launchctl enable gui/${String(uid)}/${LEGACY_HOST_LABEL}`,
    );
    await retireServer(await command);

    return true;
  } catch (cause) {
    console.error("Couldn't turn off what an older Nyte left running", cause);

    return false;
  }
}
