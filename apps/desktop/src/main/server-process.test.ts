import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { ensureServer } from "./server-process.ts";
import type { ServerCommand } from "./server-process.ts";

const folders: string[] = [];

afterEach(async () => {
  await Promise.all(
    folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })),
  );
});

async function fakeNyte(status: Record<string, string>) {
  const home = await mkdtemp(join(tmpdir(), "nyte-server-process-"));
  folders.push(home);
  const nyte = join(home, "nyte");
  await writeFile(join(home, "status.json"), JSON.stringify(status));
  await writeFile(
    nyte,
    [
      "#!/bin/sh",
      'echo "$1 $2" >> "$NYTE_HOME/calls"',
      'if [ "$2" = status ]; then cat "$NYTE_HOME/status.json"; fi',
      "",
    ].join("\n"),
  );
  await chmod(nyte, 0o755);
  const command: ServerCommand = { nyte, nyteHome: home, node: process.execPath };
  const calls = async () =>
    (await readFile(join(home, "calls"), "utf8")).trim().split("\n").filter(Boolean);

  return { command, calls };
}

const idle = async () => true;

describe("ensureServer", () => {
  test("the old app's host on the socket is never taken for the server", async () => {
    const nyte = await fakeNyte({ state: "unresponsive", this_build: "aaa" });

    await expect(ensureServer(nyte.command, idle)).resolves.toMatchObject({
      kind: "failed",
      message: expect.stringContaining("the old Nyte app's host"),
    });
    expect(await nyte.calls()).toEqual(["server status"]);
  });

  test("a stopped server is started, and one on this build is left running", async () => {
    const stopped = await fakeNyte({ state: "stopped", this_build: "aaa" });

    await expect(ensureServer(stopped.command, idle)).resolves.toEqual({ kind: "started" });
    expect(await stopped.calls()).toEqual(["server status", "server start"]);

    const current = await fakeNyte({ state: "running", build: "aaa", this_build: "aaa" });

    await expect(ensureServer(current.command, idle)).resolves.toEqual({ kind: "running" });
    expect(await current.calls()).toEqual(["server status"]);
  });

  test("a server on another build is replaced only when idle", async () => {
    const other = { state: "running", build: "bbb", this_build: "aaa" };
    const busy = await fakeNyte(other);

    await expect(ensureServer(busy.command, async () => false)).resolves.toEqual({
      kind: "stale",
    });
    expect(await busy.calls()).toEqual(["server status"]);

    const quiet = await fakeNyte(other);

    await expect(ensureServer(quiet.command, idle)).resolves.toEqual({ kind: "replaced" });
    expect(await quiet.calls()).toEqual(["server status", "server restart"]);
  });
});
