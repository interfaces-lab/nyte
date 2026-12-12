import { describe, expect, test } from "vitest";
import { retireLegacyHost } from "./legacy-host.ts";
import type { Launchctl } from "./legacy-host.ts";

const TARGET = "gui/501/ai.nyte.desktop.go.host";

const RUNNING = `${TARGET} = {\n\tactive count = 1\n\ttype = Submitted\n\tstate = running\n\n\tpid = 64274\n}\n`;
const WAITING = `${TARGET} = {\n\tactive count = 0\n\ttype = Submitted\n\tstate = not running\n}\n`;

function fakeLaunchd(state: "absent" | "running" | "waiting", stuck = false) {
  const calls: string[] = [];
  let now = state;

  const run: Launchctl = async (args) => {
    calls.push(args.join(" "));

    switch (args[0]) {
      case "print":
        return now === "absent"
          ? { ok: false, stdout: "", stderr: `Could not find service in domain` }
          : { ok: true, stdout: now === "running" ? RUNNING : WAITING, stderr: "" };
      case "bootout":
        if (!stuck) now = "absent";

        return { ok: !stuck, stdout: "", stderr: stuck ? "Boot-out failed: 5" : "" };
      default:
        return { ok: true, stdout: "", stderr: "" };
    }
  };

  return { run, calls };
}

describe("retiring the old app's host", () => {
  test("a running old host is disabled, then booted out", async () => {
    const launchd = fakeLaunchd("running");

    await expect(retireLegacyHost(launchd.run, 501)).resolves.toBe("retired");
    expect(launchd.calls).toEqual([
      `print ${TARGET}`,
      `disable ${TARGET}`,
      `bootout ${TARGET}`,
      `print ${TARGET}`,
    ]);
  });

  test("an old host that isn't running, or isn't there, is left alone", async () => {
    for (const state of ["absent", "waiting"] as const) {
      const launchd = fakeLaunchd(state);

      await expect(retireLegacyHost(launchd.run, 501)).resolves.toBe(
        state === "absent" ? "absent" : "stopped",
      );
      expect(launchd.calls).toEqual([`print ${TARGET}`]);
    }
  });

  test("a host still running after bootout is an error that names it", async () => {
    const launchd = fakeLaunchd("running", true);

    await expect(retireLegacyHost(launchd.run, 501)).rejects.toThrow(
      `launchctl bootout ${TARGET} left it running: Boot-out failed: 5`,
    );
  });
});
