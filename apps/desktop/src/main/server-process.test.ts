import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { drifted, ensureServer, runServer, stopServerIfSaved } from "./server-process.ts";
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
      'if [ "$2" = status ]; then cat "$NYTE_HOME/status.json"; exit; fi',
      'if [ "$1" = api ]; then cat "$NYTE_HOME/work.json"; exit; fi',
      'case "$*" in *--if-saved) [ -f "$NYTE_HOME/lacks-if-saved" ] && exit 2 ;; esac',
      'if [ -f "$NYTE_HOME/exit" ]; then echo "work would be lost" >&2; exit "$(cat "$NYTE_HOME/exit")"; fi',
      'echo "$*" > "$NYTE_HOME/last"',
      "",
    ].join("\n"),
  );
  await chmod(nyte, 0o755);
  const command: ServerCommand = { nyte, nyteHome: home, node: process.execPath };
  const calls = async () =>
    (await readFile(join(home, "calls"), "utf8")).trim().split("\n").filter(Boolean);

  return { command, calls };
}

describe("ensureServer", () => {
  test("the old app's host on the socket is never taken for the server", async () => {
    const nyte = await fakeNyte({ state: "unresponsive", this_build: "aaa" });

    await expect(ensureServer(nyte.command)).resolves.toMatchObject({
      kind: "failed",
      message: expect.stringContaining("the old Nyte app's host"),
    });
    expect(await nyte.calls()).toEqual(["server status"]);
  });

  test("a stopped server is started, and one on this build is left running", async () => {
    const stopped = await fakeNyte({ state: "stopped", version: "", build: "", this_build: "aaa" });

    await expect(ensureServer(stopped.command)).resolves.toEqual({ kind: "started" });
    expect(await stopped.calls()).toEqual(["server status", "server start"]);

    const current = await fakeNyte({
      state: "running",
      version: "1.2.3",
      build: "aaa",
      this_build: "aaa",
    });
    const started = await ensureServer(current.command);

    expect(started).toMatchObject({ kind: "running", status: { version: "1.2.3", build: "aaa" } });
    expect(started.kind === "running" && drifted(started.status)).toBe(false);
    expect(await current.calls()).toEqual(["server status"]);
  });

  test("a server on another build, newer or older, keeps running and is reported as drifted", async () => {
    const newer = await fakeNyte({
      state: "running",
      version: "1.3.0",
      build: "bbb",
      this_build: "aaa",
    });
    const started = await ensureServer(newer.command);

    expect(started).toEqual({
      kind: "running",
      status: {
        state: "running",
        version: "1.3.0",
        build: "bbb",
        thisBuild: "aaa",
        engine: undefined,
      },
    });
    expect(started.kind === "running" && drifted(started.status)).toBe(true);
    expect(await newer.calls()).toEqual(["server status"]);
  });
});

test("a restart runs this app's build and Electron, and one that fails says why", async () => {
  const { command } = await fakeNyte({});
  const exit = join(command.nyteHome, "exit");

  await writeFile(exit, "1");
  await expect(runServer(command, "restart")).rejects.toThrow("work would be lost");
  await rm(exit);
  await runServer(command, "restart");
  expect(await readFile(join(command.nyteHome, "last"), "utf8")).toBe(
    `server restart --home ${command.nyteHome} --node ${process.execPath}\n`,
  );
  await writeFile(exit, "3");
  await expect(runServer(command, "stop", "--if-saved")).resolves.toBe(false);
  await rm(exit);
  await expect(runServer(command, "stop", "--if-saved")).resolves.toBe(true);
  expect(await readFile(join(command.nyteHome, "last"), "utf8")).toBe(
    `server stop --home ${command.nyteHome} --if-saved\n`,
  );
});

test("a nyte without --if-saved stops the server only when no document has unsaved text", async () => {
  const { command, calls } = await fakeNyte({ state: "running", this_build: "aaa" });
  const work = join(command.nyteHome, "work.json");
  const asked = ["server stop", "server status", "api call"];

  await writeFile(join(command.nyteHome, "lacks-if-saved"), "");
  await writeFile(work, JSON.stringify({ documents: [{ path: "/a.ts" }] }));
  await expect(stopServerIfSaved(command)).resolves.toBe(false);
  expect(await calls()).toEqual(asked);
  await writeFile(work, JSON.stringify({ documents: [] }));
  await expect(stopServerIfSaved(command)).resolves.toBe(true);
  expect(await calls()).toEqual([...asked, ...asked, "server stop"]);
});
