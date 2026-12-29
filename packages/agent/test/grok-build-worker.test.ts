import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, onTestFinished, test } from "vitest";
import { sdkInstall } from "../src/harness/grok-build-install.ts";
import { grokWorkers } from "../src/harness/grok-build-workers.ts";
import type { GrokWorker } from "../src/harness/grok-build-workers.ts";
import { tempFolder } from "./agents.ts";
import { cursorMachine } from "./fake-cursor.ts";
import type { CursorMachine } from "./fake-cursor.ts";

async function startWorker(env: NodeJS.ProcessEnv = {}) {
  const machine = cursorMachine();
  const running = { ...machine.env, ...env };
  const { folder } = await sdkInstall(path.join(machine.folder, "sdk"), running).ensure();
  const worker = await grokWorkers(path.join(machine.folder, "state")).acquire(folder, running);

  onTestFinished(() => worker.release());

  return { machine, worker };
}

async function openSession(worker: GrokWorker, cwd = tempFolder()): Promise<number> {
  return (
    await worker.call("open", {
      cwd,
      apiKey: "grok_key",
      name: "Nyte chat",
      model: { id: "grok-5" },
      settingSources: ["user"],
    })
  ).session;
}

async function openAndReadPid(worker: GrokWorker, machine: CursorMachine): Promise<unknown> {
  await openSession(worker);

  return machine.sdkCalls("create").at(-1)?.["pid"];
}

describe("the Grok Build worker", () => {
  test("keeps going after the rejections the SDK leaks, and ends on any other", async () => {
    const { worker } = await startWorker();
    const session = await openSession(worker);

    for (const kind of ["shell", "closed", "stall"]) {
      expect(
        await worker.call("send", { session, message: `leak:${kind}`, model: { id: "grok-5" } }),
      ).toMatchObject({ status: "finished" });
    }
    expect(worker.hasExited).toBe(false);
    const crashed = await worker
      .call("send", { session, message: "leak:other", model: { id: "grok-5" } })
      .catch((error: unknown) => String(error));

    expect(crashed).toContain("exited with code 1");
    expect(crashed).toContain("an unexpected rejection");
    expect(worker.hasExited).toBe(true);
  });

  test("follows Cursor's cli-config to HTTP/1, and keeps sessions in files where SQLite is missing", async () => {
    const home = tempFolder();

    mkdirSync(path.join(home, ".cursor"));
    writeFileSync(
      path.join(home, ".cursor", "cli-config.json"),
      JSON.stringify({ network: { useHttp1ForAgent: true } }),
    );
    const { machine, worker } = await startWorker({ HOME: home, FAKE_CURSOR_NO_SQLITE: "1" });

    await openSession(worker);
    expect(machine.sdkCalls("configure")).toMatchObject([
      { options: { local: { useHttp1ForAgent: true } } },
    ]);
    expect(machine.sdkCalls("store")).toMatchObject([{ kind: "jsonl" }]);
  });

  test("a sign-in the owner cancels ends without a key", async () => {
    const { machine, worker } = await startWorker({ FAKE_CURSOR_LOGIN: "hang" });
    const authFile = path.join(machine.folder, "auth.json");
    const login = worker.call("login", { login: 7, authFile, apiKeyName: "Nyte" });

    await expect.poll(() => machine.sdkCalls("login").length).toBe(1);
    await worker.call("cancel_login", { login: 7 });
    await expect(login).rejects.toThrow("Login failed or timed out");
  });
});

describe("grokWorkers", () => {
  test("sessions on one copy of the SDK share a process, which ends with its last lease", async () => {
    const machine = cursorMachine();
    const { folder } = await sdkInstall(path.join(machine.folder, "sdk"), machine.env).ensure();
    const workers = grokWorkers(path.join(machine.folder, "state"));
    const first = await workers.acquire(folder, machine.env);
    const second = await workers.acquire(folder, machine.env);

    expect(await openAndReadPid(first, machine)).toBe(await openAndReadPid(second, machine));
    await first.release();
    await first.release();
    expect(second.hasExited).toBe(false);
    await second.release();
    expect(second.hasExited).toBe(true);

    const third = await workers.acquire(folder, machine.env);

    expect(await openAndReadPid(third, machine)).not.toBe(machine.sdkCalls("create")[0]?.["pid"]);
    await third.release();
  });

  test("a newer copy gets a process of its own while the old one finishes", async () => {
    const machine = cursorMachine();
    const sdk = path.join(machine.folder, "sdk");
    const { folder: old } = await sdkInstall(sdk, {
      ...machine.env,
      FAKE_NPM_VERSIONS: "1.7.0",
    }).ensure();
    const workers = grokWorkers(path.join(machine.folder, "state"));
    const before = await workers.acquire(old, machine.env);

    await sdkInstall(sdk, { ...machine.env, FAKE_NPM_VERSIONS: "1.8.0" }).copy.install(
      AbortSignal.timeout(10_000),
    );
    const after = await workers.acquire(path.join(sdk, "1.8.0"), machine.env);

    expect(await openAndReadPid(after, machine)).not.toBe(await openAndReadPid(before, machine));
    expect(before.hasExited).toBe(false);
    await before.release();
    await after.release();
  });
});
