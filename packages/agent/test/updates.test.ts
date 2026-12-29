import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, onTestFinished, test } from "vitest";
import type { Server } from "@nyte-ai/sdk/server";
import { CLAUDE_CLI } from "../src/harness/installation.ts";
import { createAgentUpdates } from "../src/harness/updates.ts";
import type { UpdatableAgent } from "../src/harness/updates.ts";
import { tempFolder } from "./agents.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const agent: UpdatableAgent = { id: "claude-code", name: "Claude Code", cli: CLAUDE_CLI };
const BEHIND = {
  version: "0.98.0",
  update: { latest: "0.101.0", command: "claude update", runs: true },
};

interface Machine {
  latest: string | undefined;
  working: boolean;
  now: number;
  asked: number;
}

function installed(installs = "0.101.0") {
  const home = tempFolder();
  const script = (name: string, body: string): string => {
    const file = path.join(home, name);

    writeFileSync(file, `#!/bin/sh\n${body}\n`);
    chmodSync(file, 0o755);

    return file;
  };
  const version = path.join(home, "version");
  const env = { HOME: home, PATH: `${home}:/usr/bin:/bin` };
  const machine: Machine = { latest: "0.101.0", working: false, now: 0, asked: 0 };
  const running = (): string => readFileSync(version, "utf8");
  const told: (string | undefined)[] = [];
  const seen: Promise<string>[] = [];
  const closing = new AbortController();
  let blob: string | undefined;

  writeFileSync(version, "0.98.0");
  script("claude", `cat '${version}'`);
  const installer = script("installer", `printf '${installs}' > '${version}'`);
  const stub = {
    call: async (_method: string, { value = blob }: { readonly value?: string }) => {
      blob = value;

      return { value };
    },
  };
  const updates = createAgentUpdates({
    agents: [agent],
    env,
    signal: closing.signal,
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- only the blobs are called
    link: { server: async () => stub as unknown as Server, connect: () => () => undefined },
    log: () => undefined,
    working: () => machine.working,
    release: async (id) => void seen.push(updates.use(id, closing.signal, async () => running())),
    replaced: async () => undefined,
    changed: () => told.push(updates.status(agent.id)?.update?.message),
    now: () => machine.now,
    find: async () => ({
      command: "claude update",
      run: { file: installer, args: [], env },
      async latest() {
        machine.asked += 1;

        return machine.latest;
      },
    }),
  });

  onTestFinished(() => closing.abort());

  return { updates, machine, told, seen, running };
}

test("an agent that is behind is listed with its update, asked for once an hour, and kept through a failed lookup", async () => {
  const { updates, machine } = installed();

  await updates.check(agent);
  await updates.check(agent);
  expect(updates.status(agent.id)).toEqual(BEHIND);
  expect(machine.asked).toBe(1);

  machine.now += HOUR;
  machine.latest = undefined;
  await updates.check(agent);
  expect(machine.asked).toBe(2);
  expect(updates.status(agent.id)).toEqual(BEHIND);
});

test("an update tells each step, and what comes for the agent meanwhile gets the new version", async () => {
  const { updates, told, seen } = installed();

  await updates.check(agent);
  expect(await updates.update(agent)).toBe("0.101.0");
  expect(await Promise.all(seen)).toEqual(["0.101.0"]);
  expect(told).toEqual([
    undefined,
    "Checking for the latest version",
    "Waiting for chats to finish",
    "Running claude update",
    undefined,
  ]);
  expect(updates.status(agent.id)).toEqual({ version: "0.101.0" });
});

test("an installer that ends well but leaves the old version in place isn't an update", async () => {
  const { updates } = installed("0.98.0");

  await updates.check(agent);
  expect(await updates.update(agent)).toBeUndefined();
  expect(updates.status(agent.id)?.update).toMatchObject({
    state: "failed",
    message: "claude update finished, but Claude Code wasn't updated.",
  });
});

test("a release is installed by itself once it has been out for a day and no agent works", async () => {
  const { updates, machine, running } = installed();
  const sweepsTo = async (version: string): Promise<void> => {
    await updates.sweep();
    expect(running()).toBe(version);
  };

  await sweepsTo("0.98.0");
  machine.now += DAY;
  updates.automatic(true);
  await sweepsTo("0.98.0");
  machine.now += DAY;
  machine.working = true;
  await sweepsTo("0.98.0");
  machine.working = false;
  await sweepsTo("0.101.0");
});

test("a copy Nyte keeps itself is listed once installed, and updated by installing it again", async () => {
  const closing = new AbortController();
  let version: string | undefined;
  const own: UpdatableAgent = {
    id: "grok-build",
    name: "Grok Build",
    copy: {
      version: () => version,
      command: "npm install @cursor/sdk@^1.7.0",
      latest: async () => "1.8.0",
      async install() {
        version = "1.8.0";
      },
    },
  };
  const updates = createAgentUpdates({
    agents: [own],
    env: {},
    signal: closing.signal,
    log: () => undefined,
    working: () => false,
    release: async () => undefined,
    replaced: async () => undefined,
    changed: () => undefined,
    drainMs: 0,
  });

  onTestFinished(() => closing.abort());
  await updates.check(own);
  expect(updates.status(own.id)).toBeUndefined();
  version = "1.6.0";
  await updates.check(own);
  expect(updates.status(own.id)).toEqual({
    version: "1.6.0",
    update: { latest: "1.8.0", command: "npm install @cursor/sdk@^1.7.0", runs: true },
  });
  expect(await updates.update(own)).toBe("1.8.0");
  expect(updates.status(own.id)).toEqual({ version: "1.8.0" });
});

test("a newer release starts the day again, and one that fails twice is left", async () => {
  const { updates, machine, told } = installed("0.98.0");
  const attempts = (): number => told.filter((said) => said === "Running claude update").length;

  updates.automatic(true);
  await updates.sweep();
  machine.now += DAY;
  machine.latest = "0.102.0";
  await updates.sweep();
  expect(attempts()).toBe(0);

  for (let day = 0; day < 4; day += 1) {
    machine.now += DAY;
    await updates.sweep();
  }
  expect(attempts()).toBe(2);
});
