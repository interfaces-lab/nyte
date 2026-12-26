import { chmod, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ConnectionState } from "@nyte-ai/sdk/connect";
import { describe, expect, onTestFinished, test, vi } from "vitest";
import { temporaryFolder } from "../../test/temporary-folder.ts";
import {
  drifted,
  ensureServer,
  replaceRuntime,
  restartServer,
  reviveServer,
  runServer,
  serverCrashed,
  stopServerIfSaved,
} from "./server-process.ts";
import type { ServerCommand } from "./server-process.ts";

async function fakeNyte(status: Record<string, string>) {
  const home = temporaryFolder("nyte-server-process-");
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
      'if [ -f "$NYTE_HOME/exit" ]; then cat "$NYTE_HOME/stderr" >&2 2>/dev/null; exit "$(cat "$NYTE_HOME/exit")"; fi',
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

const ASKED = ["server start", "server status"];

describe("ensureServer", () => {
  test("the old app's host on the socket is never taken for the server", async () => {
    const nyte = await fakeNyte({ state: "unresponsive", this_build: "aaa" });

    await writeFile(join(nyte.command.nyteHome, "exit"), "1");
    await expect(ensureServer(nyte.command)).resolves.toMatchObject({
      kind: "failed",
      message: expect.stringContaining("the old Nyte app's host"),
    });
    expect(await nyte.calls()).toEqual(ASKED);
  });

  test("a server that exits while starting is reported in nyte's own words", async () => {
    const nyte = await fakeNyte({ state: "stopped", this_build: "aaa" });

    await writeFile(join(nyte.command.nyteHome, "exit"), "1");
    await writeFile(join(nyte.command.nyteHome, "stderr"), "✗ work would be lost\n");
    await expect(ensureServer(nyte.command)).resolves.toEqual({
      kind: "failed",
      message: "work would be lost",
    });
  });

  test("the server is started without asking first, and one on this build hasn't drifted", async () => {
    const current = await fakeNyte({
      state: "running",
      version: "1.2.3",
      build: "aaa",
      this_build: "aaa",
    });
    const started = await ensureServer(current.command);

    expect(started).toMatchObject({ kind: "running", status: { version: "1.2.3", build: "aaa" } });
    expect(started.kind === "running" && drifted(started.status)).toBe(false);
    expect(await current.calls()).toEqual(ASKED);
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
    expect(await newer.calls()).toEqual(ASKED);
  });
});

test("only a server of this build whose engine never came is restarted for another runtime", async () => {
  const running = { state: "running", build: "aaa", this_build: "aaa", engine: "not_connected" };
  const stuck = await fakeNyte(running);

  await replaceRuntime(stuck.command);
  expect(await readFile(join(stuck.command.nyteHome, "last"), "utf8")).toBe(
    `server restart --home ${stuck.command.nyteHome} --node ${process.execPath} --if-safe\n`,
  );

  for (const other of [{ build: "bbb" }, { engine: "connected" }, { state: "stopped" }]) {
    const { command, calls } = await fakeNyte({ ...running, ...other });

    await replaceRuntime(command);
    expect(await calls()).toEqual(["server status"]);
  }
});

test("a restart runs this app's build and Electron, and one that fails says why", async () => {
  const { command } = await fakeNyte({});
  const exit = join(command.nyteHome, "exit");

  await writeFile(exit, "1");
  await writeFile(
    join(command.nyteHome, "stderr"),
    `  Restarting the Nyte server…\nError: The Nyte server didn't answer server.stop within 30 s\n  Home  ${command.nyteHome}\n\n  Check it:\n    nyte server status\n`,
  );
  await expect(runServer(command, "restart")).rejects.toThrow(
    /^The Nyte server didn't answer within 30 s$/u,
  );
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

test("a server that doesn't answer is restarted by force, and one that does isn't", async () => {
  const hung = await fakeNyte({ state: "unresponsive", this_build: "aaa" });

  await restartServer(hung.command);
  expect(await readFile(join(hung.command.nyteHome, "last"), "utf8")).toContain("--force");

  const running = await fakeNyte({ state: "running", this_build: "aaa" });

  await restartServer(running.command);
  expect(await readFile(join(running.command.nyteHome, "last"), "utf8")).not.toContain("--force");
});

test("a server that left its socket behind crashed, and one that stopped took it away", async () => {
  const { command } = await fakeNyte({ state: "stopped", this_build: "aaa" });
  const socket = join(command.nyteHome, "nyte.sock");

  await expect(serverCrashed(command, socket)).resolves.toBe(false);
  await writeFile(socket, "");
  await expect(serverCrashed(command, socket)).resolves.toBe(true);
});

test("a crashed server is started again, once a minute at most, and a stopped one isn't", async () => {
  vi.useFakeTimers();
  onTestFinished(() => void vi.useRealTimers());
  const OPEN: ConnectionState = {
    kind: "open",
    fit: "fits",
    server: { version: "1", build: "a", schema: "s", id: "server", name: "Studio" },
  };
  const AWAY: ConnectionState = { kind: "away", reason: "", since: 0, unstable: false };
  let state: ConnectionState = OPEN;
  let heard = (): void => undefined;
  let crashed = false;
  const start = vi.fn();
  const become = async (next: ConnectionState): Promise<void> => {
    state = next;
    heard();
    await vi.advanceTimersByTimeAsync(0);
  };

  reviveServer(
    {
      state: {
        get: () => state,
        subscribe: (listener) => {
          heard = listener;

          return () => undefined;
        },
      },
    },
    { crashed: async () => crashed, start },
  );

  await become(AWAY);
  expect(start).not.toHaveBeenCalled();

  crashed = true;
  await become(OPEN);
  await become(AWAY);
  expect(start).toHaveBeenCalledTimes(1);

  await become(OPEN);
  await become(AWAY);
  expect(start).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(start).toHaveBeenCalledTimes(2);
});
