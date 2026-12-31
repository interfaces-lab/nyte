import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { parseArgs, promisify } from "node:util";
import { returnTable } from "./report.ts";
import type { Return } from "./report.ts";
import { recoveredSince, savedRecoveries } from "./saved-recoveries.ts";
import type { SavedRecovery } from "./saved-recoveries.ts";

const USAGE = `Leaves Nyte on a real iPhone and comes back to it, and reads from the app's own log how that went.

  node phone.ts --device <name or UDID>

  --away <seconds,...>   how long to stay away each time (20,90,240)
  --rounds <n>           how often to go through them (3)
  --launches <n>         cold starts to measure at the end (3)
  --out <dir>            where results go (/tmp/nyte-reconnect)

The iPhone has to be unlocked, stay so, and have the build under test on it. It opens Settings to leave Nyte.`;

const run = promisify(execFile);
const NYTE = "dev.nyte.ios.preview";
const ELSEWHERE = "com.apple.Preferences";
const FINISHES_WITHIN_MS = 45_000;

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      device: { type: "string" },
      away: { type: "string", default: "20,90,240" },
      rounds: { type: "string", default: "3" },
      launches: { type: "string", default: "3" },
      out: { type: "string", default: "/tmp/nyte-reconnect" },
    },
  });
  const { device } = values;
  if (device === undefined) {
    console.log(USAGE);
    process.exitCode = 2;
    return;
  }
  const out = resolve(values.out);
  mkdirSync(out, { recursive: true });
  const phone = onPhone(device, out);
  const measured: Return[] = [];
  const keep = (group: string, recovery: SavedRecovery): void => {
    measured.push({
      group,
      connectMs: recovery.steps.heard ?? FINISHES_WITHIN_MS,
      dials: recovery.dials,
      words: recovery.shown.map(({ label, ms }) => `${label} at ${(ms / 1000).toFixed(1)} s`),
    });
    console.error(`${group}: ${JSON.stringify(recovery)}`);
    writeFileSync(join(out, "phone.json"), JSON.stringify(measured, null, 2));
  };

  await phone.open(NYTE);
  const waits = values.away.split(",").map(Number);
  for (let round = 0; round < Number(values.rounds); round += 1) {
    for (const seconds of waits) {
      await phone.open(ELSEWHERE);
      await pause(seconds * 1000);
      const from = Date.now();
      await phone.open(NYTE);
      const recovery = await phone.recovered(from, "foreground");
      keep(`away ${seconds} s, ${recovery.dials > 0 ? "reconnected" : "kept"}`, recovery);
    }
  }
  for (let launch = 0; launch < Number(values.launches); launch += 1) {
    const from = Date.now();
    await phone.open(NYTE, "--terminate-existing");
    keep("cold start", await phone.recovered(from, "launch"));
  }
  console.log(returnTable(measured));
}

function onPhone(device: string, out: string) {
  const devicectl = (...args: string[]) =>
    run("xcrun", ["devicectl", "device", ...args], { timeout: 60_000 });
  const file = join(out, "nyte.recoveries");

  return {
    async open(app: string, ...options: string[]): Promise<void> {
      await devicectl("process", "launch", "--device", device, ...options, app);
    },
    async recovered(from: number, reason: SavedRecovery["reason"]): Promise<SavedRecovery> {
      const deadline = Date.now() + FINISHES_WITHIN_MS;
      for (;;) {
        await pause(2000);
        await devicectl(
          "copy",
          "from",
          "--device",
          device,
          "--domain-type",
          "appDataContainer",
          "--domain-identifier",
          NYTE,
          "--source",
          "Documents/mmkv/nyte.recoveries",
          "--destination",
          file,
        );
        const saved = savedRecoveries(readFileSync(file));
        const found = recoveredSince(saved, from - CLOCKS_APART_MS, reason);
        if (found?.steps.heard !== undefined) return found;
        if (Date.now() < deadline) continue;
        if (found !== undefined) return found;
        throw new Error("Nyte wrote nothing about this return. Is the iPhone locked?");
      }
    },
  };
}

const CLOCKS_APART_MS = 1500;

await main();
