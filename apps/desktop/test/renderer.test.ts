import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, globSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

const START_RUN = `
  import { startRenderer } from "./renderer.ts";
  await startRenderer();
`;

const BUSY_LOCKF = "#!/bin/sh\necho asked >&2\nexit 75\n";

function startRun(home: string) {
  const bin = join(home, "bin");

  mkdirSync(bin);
  writeFileSync(join(bin, "lockf"), BUSY_LOCKF, { mode: 0o755 });

  return spawn(process.execPath, ["--input-type=module", "--eval", START_RUN], {
    cwd: import.meta.dirname,
    env: { ...process.env, HOME: home, TMPDIR: home, PATH: `${bin}:${process.env["PATH"]}` },
    stdio: ["ignore", "ignore", "pipe"],
  });
}

describe("startRenderer, up to the Electron lock", () => {
  let home: string;
  let ended: string;
  let running: string;
  let run: ReturnType<typeof startRun>;
  let said: string;

  beforeAll(async () => {
    home = mkdtempSync(join(tmpdir(), "nyte-renderer-"));
    ended = join(home, `nyte-fixtures-${spawnSync(process.execPath, ["--version"]).pid}`);
    running = join(home, `nyte-fixtures-${process.pid}`);
    mkdirSync(ended);
    mkdirSync(running);
    run = startRun(home);
    const [chunk] = await once(run.stderr, "data");

    said = String(chunk);
  }, 60_000);

  afterAll(async () => {
    if (run.exitCode === null) {
      run.kill();
      await once(run, "exit");
    }
    rmSync(home, { recursive: true, force: true });
  });

  test("a run builds its fixtures before it asks for the Electron lock", () => {
    expect(said).toBe("asked\n");
    expect(
      globSync("*/index.html", { cwd: home }),
      "the run asked for the lock before its fixtures were built",
    ).toEqual([`nyte-fixtures-${run.pid}/index.html`]);
  });

  test("a run removes the fixtures of runs that have ended, and leaves a running one's", () => {
    expect(existsSync(ended), "an ended run's fixtures are still there").toBe(false);
    expect(existsSync(running), "a running run's fixtures were removed").toBe(true);
  });
});
