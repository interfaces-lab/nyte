import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import {
  installStagedBuild,
  parseStagedBuild,
  readStagedBuild,
  shownStagedBuild,
  watchStagedBuild,
} from "./staged-build.ts";

let home: string | undefined;

afterEach(() => {
  if (home !== undefined) rmSync(home, { recursive: true, force: true });
  home = undefined;
});

function manifest(app: string, version = "0.4.3-nightly.20261219"): string {
  return JSON.stringify({
    version,
    app,
    built_at: "2026-12-19T20:30:44.000Z",
    source: { commit: "abc1234", dirty: true },
    parts: ["app", "server", "unknown"],
  });
}

function stagedHome(): { stagedJson: string; app: string; bundle: string; updates: string } {
  home = mkdtempSync(join(tmpdir(), "nyte-staged-"));
  const updates = join(home, "updates");
  const app = join(updates, "nyte-0.4.3-20261219T203044Z", "Nyte.app");
  const bundle = join(home, "Applications", "Nyte.app");

  mkdirSync(app, { recursive: true });
  writeFileSync(join(app, "version"), "new");
  mkdirSync(bundle, { recursive: true });
  writeFileSync(join(bundle, "version"), "old");

  return { stagedJson: join(updates, "staged.json"), app, bundle, updates };
}

test("staged.json is read as install-desktop writes it, keeping only the parts it names", () => {
  expect(parseStagedBuild(manifest("/Users/me/.nyte/updates/x/Nyte.app"))).toEqual({
    version: "0.4.3-nightly.20261219",
    app: "/Users/me/.nyte/updates/x/Nyte.app",
    builtAt: "2026-12-19T20:30:44.000Z",
    source: { commit: "abc1234", dirty: true },
    parts: ["app", "server"],
  });
  expect(parseStagedBuild(manifest("relative/Nyte.app"))).toBeUndefined();
  expect(parseStagedBuild("{")).toBeUndefined();
  expect(parseStagedBuild(JSON.stringify({ version: "1", app: "/a" }))).toBeUndefined();
});

test("a staged build counts only while its bundle is there, and the windows never see its path", () => {
  const { stagedJson, app } = stagedHome();

  expect(readStagedBuild(stagedJson)).toBeUndefined();
  writeFileSync(stagedJson, manifest(app));
  expect(readStagedBuild(stagedJson)?.app).toBe(app);
  expect(shownStagedBuild(readStagedBuild(stagedJson))).not.toHaveProperty("app");
  expect(readStagedBuild(stagedJson, () => false)).toBeUndefined();
});

test("watching staged.json tells each new staged build, and its removal, once", async () => {
  const { stagedJson, app } = stagedHome();
  const heard: (string | undefined)[] = [];
  const stop = watchStagedBuild(stagedJson, (staged) => heard.push(staged?.version), 20);

  await vi.waitFor(() => {
    writeFileSync(stagedJson, manifest(app));
    expect(heard).toEqual(["0.4.3-nightly.20261219"]);
  });
  await vi.waitFor(() => {
    writeFileSync(stagedJson, manifest(app, "0.4.4"));
    expect(heard).toEqual(["0.4.3-nightly.20261219", "0.4.4"]);
  });
  rmSync(stagedJson);
  await vi.waitFor(() => expect(heard).toEqual(["0.4.3-nightly.20261219", "0.4.4", undefined]));
  stop();
});

test("installing a staged build quits, and once the app has exited swaps the bundle and forgets staged.json", () => {
  const { stagedJson, app, bundle, updates } = stagedHome();
  const order: string[] = [];
  let swap: { script: string; args: readonly string[] } | undefined;

  writeFileSync(stagedJson, manifest(app));
  const staged = readStagedBuild(stagedJson);

  if (staged === undefined) throw new Error("staged.json didn't read");
  installStagedBuild({
    staged,
    bundle,
    stagedJson,
    pid: 999_999,
    quit: () => order.push("quit"),
    run: (script, args) => {
      order.push("helper");
      swap = { script, args };
    },
  });

  expect(order).toEqual(["helper", "quit"]);
  if (swap === undefined) throw new Error("no helper ran");
  const opened = execFileSync("/bin/sh", ["-c", swap.script, "nyte-swap", ...swap.args], {
    encoding: "utf8",
    env: { ...process.env, NYTE_SWAP_OPEN: "echo" },
  });

  expect(readFileSync(join(bundle, "version"), "utf8")).toBe("new");
  expect(opened.trim()).toBe(bundle);
  expect(existsSync(join(updates, "nyte-0.4.3-20261219T203044Z"))).toBe(false);
  expect(existsSync(stagedJson)).toBe(false);
});

test("a staged.json naming a newer build is kept when an older one is swapped in", () => {
  const { stagedJson, app, bundle } = stagedHome();
  let swap: readonly string[] = [];
  let script = "";

  writeFileSync(stagedJson, manifest(app));
  const staged = readStagedBuild(stagedJson);

  if (staged === undefined) throw new Error("staged.json didn't read");
  installStagedBuild({
    staged,
    bundle,
    stagedJson,
    pid: 999_999,
    quit: () => undefined,
    run: (body, args) => {
      script = body;
      swap = args;
    },
  });
  writeFileSync(stagedJson, manifest("/elsewhere/Nyte.app", "0.4.5"));
  execFileSync("/bin/sh", ["-c", script, "nyte-swap", ...swap], {
    env: { ...process.env, NYTE_SWAP_OPEN: "true" },
  });

  expect(readFileSync(join(bundle, "version"), "utf8")).toBe("new");
  expect(parseStagedBuild(readFileSync(stagedJson, "utf8"))?.version).toBe("0.4.5");
});

test("a quiet install opens the new app with the options that keep it hidden", () => {
  const { stagedJson, app, bundle } = stagedHome();
  let swap: readonly string[] = [];
  let script = "";

  writeFileSync(stagedJson, manifest(app));
  const staged = readStagedBuild(stagedJson);

  if (staged === undefined) throw new Error("staged.json didn't read");
  installStagedBuild({
    staged,
    bundle,
    stagedJson,
    pid: 999_999,
    openOptions: ["-g", "-j"],
    quit: () => undefined,
    run: (body, args) => {
      script = body;
      swap = args;
    },
  });
  const opened = execFileSync("/bin/sh", ["-c", script, "nyte-swap", ...swap], {
    encoding: "utf8",
    env: { ...process.env, NYTE_SWAP_OPEN: "echo" },
  });

  expect(opened.trim()).toBe(`-g -j ${bundle}`);
  expect(readFileSync(join(bundle, "version"), "utf8")).toBe("new");
});
