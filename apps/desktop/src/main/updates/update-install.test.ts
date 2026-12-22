import type { UpdateState } from "../../shared/update-state.ts";
import { expect, test } from "vitest";
import { createUpdateController, firstLine } from "./update-controller.ts";

function setup() {
  const feed = { version: "0.4.1" };
  const archives = new Set<string>();
  const states: UpdateState[] = [];
  const logs: { event: string; details: unknown }[] = [];
  const installs: string[] = [];
  let downloads = 0;
  let prepares = 0;
  let install = (): boolean => {
    installs.push("install");

    return true;
  };

  const controller = createUpdateController({
    updater: {
      checkForUpdates: () => {
        const info = {
          version: feed.version,
          files: [],
          path: "Nyte.zip",
          sha512: "test",
          releaseDate: "2026-09-04",
        };

        return Promise.resolve({ isUpdateAvailable: true, updateInfo: info, versionInfo: info });
      },
      downloadUpdate: () => {
        downloads += 1;
        const archive = `/cache/Nyte-${feed.version}.zip`;

        archives.add(archive);

        return Promise.resolve([archive]);
      },
    },
    currentVersion: "0.4.0",
    activity: () => Promise.resolve({ runs: 0, jobs: 0 }),
    prepare: () => {
      prepares += 1;

      return Promise.resolve();
    },
    restart: () => install(),
    publish: (state) => states.push(state),
    message: () => Promise.resolve({ response: 0 }),
    log: (event, details) => logs.push({ event, details }),
    exists: (path) => archives.has(path),
  });

  return {
    controller,
    feed,
    archives,
    states,
    logs,
    installs,
    downloads: () => downloads,
    prepares: () => prepares,
    failInstall: (message: string) => {
      install = () => {
        throw new Error(message);
      };
    },
    installWorks: () => {
      install = () => {
        installs.push("install");

        return true;
      };
    },
  };
}

test("an install that fails to start says why, and a later click installs", async () => {
  const harness = setup();

  await harness.controller.check();
  harness.failInstall("ENOENT: the cached update was deleted");
  await harness.controller.click();

  expect(harness.controller.state()).toEqual({
    kind: "failed",
    version: "0.4.1",
    message: "ENOENT: the cached update was deleted",
  });

  harness.installWorks();
  await harness.controller.click();
  expect(harness.installs).toEqual(["install"]);
  expect(harness.controller.state()).toEqual({ kind: "installing", version: "0.4.1" });
});

test("an install that is called off, or that Nyte can't leave for, stays ready and is prepared once", async () => {
  const harness = setup();

  await harness.controller.check();
  const installing = harness.controller.install(() => {
    throw new Error("the owner is quitting");
  });

  harness.controller.callOff();
  await installing;
  expect(harness.controller.state()).toEqual({ kind: "ready", version: "0.4.1" });

  await harness.controller.install(() => false);
  expect(harness.controller.state()).toEqual({ kind: "ready", version: "0.4.1" });

  await harness.controller.click();
  expect(harness.installs).toEqual(["install"]);
  expect(harness.prepares()).toBe(1);

  harness.controller.callOff();
  harness.feed.version = "0.4.2";
  await harness.controller.check();
  await harness.controller.click();
  expect(harness.prepares()).toBe(2);
});

test("an update whose download has gone is downloaded again before it installs", async () => {
  const harness = setup();

  await harness.controller.check();
  harness.archives.clear();

  expect(harness.controller.downloaded()).toBe(false);
  await harness.controller.relaunch();
  expect(harness.installs).toEqual([]);

  await harness.controller.click();
  expect(harness.downloads()).toBe(2);
  expect(harness.installs).toEqual(["install"]);
});

test("a ready update gives way to a newer one, and only a newer one", async () => {
  const harness = setup();

  await harness.controller.check();
  await harness.controller.check();
  expect(harness.downloads()).toBe(1);
  expect(harness.controller.state()).toEqual({ kind: "ready", version: "0.4.1" });

  harness.feed.version = "0.4.2";
  await harness.controller.check();
  expect(harness.downloads()).toBe(2);
  expect(harness.controller.state()).toEqual({ kind: "ready", version: "0.4.2" });
  expect(harness.states).not.toContainEqual({ kind: "current" });
});

test("what an update error says keeps no credentials or query strings", () => {
  expect(
    firstLine(
      new Error(
        "HttpError: 403 https://user:secret@mirror.example/latest-mac.yml?token=ghp_1234#frag\nstack",
      ),
    ),
  ).toBe("HttpError: 403 https://mirror.example/latest-mac.yml");
});
