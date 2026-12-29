import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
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
  stopKeeping,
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
      'if [ "$2" = restart ] && [ -f "$NYTE_HOME/busy" ]; then exit 3; fi',
      'if [ "$2" = restart ] && [ -f "$NYTE_HOME/next" ]; then mv "$NYTE_HOME/next" "$NYTE_HOME/status.json"; fi',
      'case "$*" in *--if-kept) [ -f "$NYTE_HOME/lacks-if-kept" ] && exit 2 ;; esac',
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
  test("a staged server restarts safely only when its app opens", async () => {
    const running = { state: "running", version: "1.2.3", build: "old", this_build: "new" };
    const { command, calls } = await fakeNyte(running);
    const home = command.nyteHome;
    await mkdir(join(home, "updates"));
    const pending = join(home, "updates", "restart-server");
    await writeFile(pending, "1.2.4");
    await writeFile(join(home, "nyte.version"), "1.2.3");
    await ensureServer(command, home);
    expect(await calls()).toEqual(ASKED);

    await writeFile(join(home, "nyte.version"), "1.2.4");
    await writeFile(join(home, "busy"), "");
    await expect(ensureServer(command, home)).resolves.toMatchObject({
      kind: "running",
      status: { build: "old" },
    });
    expect(await readFile(pending, "utf8")).toBe("1.2.4");
    await rm(join(home, "busy"));
    await writeFile(join(home, "next"), JSON.stringify({ ...running, build: "new" }));
    await expect(ensureServer(command, home)).resolves.toMatchObject({
      kind: "running",
      status: { build: "new" },
    });
    expect(await readFile(join(home, "last"), "utf8")).toContain("--if-safe");
    await expect(readFile(pending)).rejects.toMatchObject({ code: "ENOENT" });
  });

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
  await expect(runServer(command, "restart", "--if-safe")).resolves.toBe(false);
  await rm(exit);
  await expect(runServer(command, "stop")).resolves.toBe(true);
  expect(await readFile(join(command.nyteHome, "last"), "utf8")).toBe(
    `server stop --home ${command.nyteHome}\n`,
  );
});

test("a server that keeps its unsaved text is stopped and restarted without a question", async () => {
  const { command, calls } = await fakeNyte({ state: "running", this_build: "aaa" });
  const mayLose = vi.fn(async () => false);

  await expect(stopKeeping(command, "stop", mayLose)).resolves.toBe(true);
  await expect(restartServer(command, mayLose)).resolves.toBe(true);
  expect(await calls()).toEqual(["server stop", "server status", "server restart"]);
  expect(await readFile(join(command.nyteHome, "last"), "utf8")).toContain("--if-kept");
  expect(mayLose).not.toHaveBeenCalled();
});

test("a server that can't keep its text says which, and stops only when the owner agrees", async () => {
  const { command, calls } = await fakeNyte({ state: "running", this_build: "aaa" });
  const mayLose = vi.fn(async (_question: string) => false);

  await writeFile(join(command.nyteHome, "exit"), "3");
  await writeFile(
    join(command.nyteHome, "stderr"),
    `Error: Can't keep all unsaved text, so the Nyte server keeps running\n  Server reported can't keep the unsaved text of /w/a.ts, /w/b.ts: no space left on device\n`,
  );
  await expect(stopKeeping(command, "stop", mayLose)).resolves.toBe(false);
  expect(mayLose).toHaveBeenCalledExactlyOnceWith(
    "The server can't keep the unsaved text of /w/a.ts, /w/b.ts: no space left on device. That text will be lost.",
  );
  expect(await calls()).toEqual(["server stop"]);
  mayLose.mockImplementation(async () => {
    await rm(join(command.nyteHome, "exit"));

    return true;
  });
  await expect(stopKeeping(command, "stop", mayLose)).resolves.toBe(true);
  expect(await calls()).toEqual(["server stop", "server stop", "server stop"]);
});

test("a server with no runtime named starts on the Node on PATH", async () => {
  const { command } = await fakeNyte({});
  const onPath = { ...command, node: undefined };

  await runServer(onPath, "restart");
  expect(await readFile(join(command.nyteHome, "last"), "utf8")).toBe(
    `server restart --home ${command.nyteHome}\n`,
  );
});

test("a stop that lost the text it was allowed to lose is done", async () => {
  const { command } = await fakeNyte({ state: "running", this_build: "aaa" });

  await writeFile(join(command.nyteHome, "exit"), "4");
  await expect(runServer(command, "stop")).resolves.toBe(true);
  await expect(runServer(command, "restart")).resolves.toBe(true);
});

test("a nyte or a server of an earlier version is asked for its unsaved files, and so is the owner", async () => {
  const { command, calls } = await fakeNyte({ state: "running", this_build: "aaa" });
  const work = join(command.nyteHome, "work.json");
  const mayLose = vi.fn(async (_question: string) => false);
  const stop = () => stopKeeping(command, "stop", mayLose);

  await writeFile(join(command.nyteHome, "lacks-if-kept"), "");
  await writeFile(work, JSON.stringify({ documents: [{ path: "/w/a.ts" }] }));
  await expect(stop()).resolves.toBe(false);
  expect(mayLose).toHaveBeenLastCalledWith("Your unsaved changes in a.ts will be lost.");
  await writeFile(work, "?");
  await expect(stop()).resolves.toBe(false);
  expect(mayLose).toHaveBeenLastCalledWith("Your unsaved changes will be lost.");
  mayLose.mockClear();
  await writeFile(work, JSON.stringify({ documents: [] }));
  await expect(stop()).resolves.toBe(true);
  expect(mayLose).not.toHaveBeenCalled();
  const asked = ["server stop", "api call"];

  expect(await calls()).toEqual([...asked, ...asked, ...asked, "server stop"]);
});

test("a server that doesn't answer is restarted by force, and one that does isn't", async () => {
  const hung = await fakeNyte({ state: "unresponsive", this_build: "aaa" });

  await restartServer(hung.command, async () => false);
  expect(await readFile(join(hung.command.nyteHome, "last"), "utf8")).toContain("--force");

  const running = await fakeNyte({ state: "running", this_build: "aaa" });

  await restartServer(running.command, async () => false);
  expect(await readFile(join(running.command.nyteHome, "last"), "utf8")).not.toContain("--force");
});

test("a server that left its socket behind crashed, and one that stopped took it away", async () => {
  const { command } = await fakeNyte({ state: "stopped", this_build: "aaa" });
  const socket = join(command.nyteHome, "nyte.sock");

  await expect(serverCrashed(command, socket)).resolves.toBe(false);
  await writeFile(socket, "");
  await expect(serverCrashed(command, socket)).resolves.toBe(true);
});

test("a server that the owner stops while its crash is looked into stays stopped", async () => {
  const { command } = await fakeNyte({ state: "stopped", this_build: "aaa" });
  const socket = join(command.nyteHome, "nyte.sock");

  await writeFile(socket, "");
  await writeFile(
    command.nyte,
    `#!/bin/sh\ncat "$NYTE_HOME/status.json"\nrm "$NYTE_HOME/nyte.sock"\n`,
  );
  await expect(serverCrashed(command, socket)).resolves.toBe(false);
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
  let quitting = false;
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
    { crashed: async () => crashed, start, quitting: () => quitting },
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

  await become(OPEN);
  await become(AWAY);
  quitting = true;
  await vi.advanceTimersByTimeAsync(120_000);
  expect(start, "a quit begins while the start waits").toHaveBeenCalledTimes(2);
  quitting = false;
  await vi.advanceTimersByTimeAsync(1000);
  expect(start, "the quit is called off").toHaveBeenCalledTimes(3);
});
