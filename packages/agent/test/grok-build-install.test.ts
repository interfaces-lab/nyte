import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { sdkInstall } from "../src/harness/grok-build-install.ts";
import { cursorMachine } from "./fake-cursor.ts";

describe("sdkInstall", () => {
  test("installs @cursor/sdk the first time it is needed, once for callers that ask together", async () => {
    const machine = cursorMachine();
    const folder = path.join(machine.folder, "sdk");
    const install = sdkInstall(folder, machine.env);

    expect(install.installed()).toBeUndefined();
    expect(install.copy.version()).toBeUndefined();
    const [first, second] = await Promise.all([install.ensure(), install.ensure()]);

    expect(first).toEqual({ version: "1.7.0", folder: path.join(folder, "1.7.0") });
    expect(second).toEqual(first);
    expect(machine.npmCalls()).toHaveLength(1);
    expect(machine.npmCalls()[0]).toEqual(
      expect.arrayContaining(["install", "--ignore-scripts", "@cursor/sdk@^1.7.0"]),
    );
    expect(readFileSync(path.join(folder, "current"), "utf8")).toBe("1.7.0");
    expect(install.copy.version()).toBe("1.7.0");
    expect(readdirSync(folder).filter((name) => name.startsWith(".staging"))).toEqual([]);
  });

  test("an update installs the newest 1.x beside the copy in use and drops older ones", async () => {
    const machine = cursorMachine();
    const folder = path.join(machine.folder, "sdk");
    const offering = (versions: string) =>
      sdkInstall(folder, { ...machine.env, FAKE_NPM_VERSIONS: versions });
    const update = (versions: string) =>
      offering(versions).copy.install(AbortSignal.timeout(10_000));

    await offering("1.6.0").ensure();
    expect(await offering("1.6.0,1.7.0").copy.latest(AbortSignal.timeout(10_000))).toBe("1.7.0");
    await update("1.6.0,1.7.0");
    await update("1.6.0,1.7.0,1.8.0");

    expect(offering("").installed()?.version).toBe("1.8.0");
    expect(
      readdirSync(folder)
        .filter((name) => /^\d/u.test(name))
        .toSorted(),
    ).toEqual(["1.7.0", "1.8.0"]);
  });

  test("without npm the install says how to get it, and a failed npm says what it said", async () => {
    const machine = cursorMachine();
    const folder = path.join(machine.folder, "sdk");

    await expect(
      sdkInstall(folder, { HOME: machine.home, PATH: "/nowhere" }).ensure(),
    ).rejects.toThrow("Install Node.js from https://nodejs.org");
    await expect(
      sdkInstall(folder, { ...machine.env, FAKE_NPM_FAIL: "1" }).ensure(),
    ).rejects.toThrow("npm couldn't install @cursor/sdk: npm ERR! network request failed");
    expect(existsSync(path.join(folder, "current"))).toBe(false);
  });
});
