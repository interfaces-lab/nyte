import type { ServerActivity, UpdateState } from "../../shared/update-state.ts";
import type { MessageBoxOptions } from "electron";
import { describe, expect, test } from "vitest";
import { createUpdateController, firstLine } from "./update-controller.ts";

function setup({
  available = true,
  unreachable,
  prepare = async () => undefined,
}: { available?: boolean; unreachable?: Error; prepare?: () => Promise<void> } = {}) {
  let activity: ServerActivity = { runs: 0, jobs: 0 };
  const feed = { version: "0.4.1" };
  const archives = new Set<string>();
  let download = async (): Promise<string[]> => [`/cache/Nyte-${feed.version}.zip`];
  let restartFailure: Error | undefined;
  let response = 0;
  const states: UpdateState[] = [];
  const dialogs: MessageBoxOptions[] = [];
  const events: string[] = [];
  let stays = false;
  let checks = 0;
  let downloads = 0;

  const controller = createUpdateController({
    updater: {
      checkForUpdates: async () => {
        checks++;
        if (unreachable !== undefined) throw unreachable;
        const info = {
          version: feed.version,
          files: [],
          path: "Nyte.zip",
          sha512: "test",
          releaseDate: "2026-09-04",
        };

        return { isUpdateAvailable: available, updateInfo: info, versionInfo: info };
      },
      downloadUpdate: async () => {
        downloads++;
        const paths = await download();

        for (const path of paths) archives.add(path);

        return paths;
      },
    },
    currentVersion: "0.4.0",
    activity: async () => activity,
    prepare: async () => {
      events.push("prepare");
      await prepare();
    },
    restart: async () => {
      if (restartFailure !== undefined) throw restartFailure;
      if (stays) return false;
      events.push("install");

      return true;
    },
    publish: (state) => {
      states.push(state);
    },
    message: async (options) => {
      dialogs.push(options);

      return { response };
    },
    log: () => undefined,
    exists: (path) => archives.has(path),
  });

  return {
    controller,
    feed,
    archives,
    states,
    dialogs,
    events,
    checks: () => checks,
    downloads: () => downloads,
    setActivity: (next: ServerActivity) => {
      activity = next;
    },
    setDownload: (next: () => Promise<string[]>) => {
      download = next;
    },
    setRestartFailure: (next: Error | undefined) => {
      restartFailure = next;
    },
    stay: () => {
      stays = true;
    },
    setResponse: (next: number) => {
      response = next;
    },
  };
}

describe("desktop updates", () => {
  test("an owner who stays, to save text that can't be kept, has the update ready as before", async () => {
    const harness = setup();

    await harness.controller.check();
    harness.stay();
    await harness.controller.relaunch();
    expect(harness.controller.state()).toEqual({ kind: "ready", version: "0.4.1" });
    expect(harness.events).toEqual(["prepare"]);
  });

  test("a background check downloads silently, and a failed download is retried by the next check", async () => {
    const harness = setup();
    harness.setDownload(async () => {
      throw new Error("checksum mismatch");
    });
    await harness.controller.check();
    harness.setDownload(async () => {
      harness.controller.progress(42);

      return ["verified.zip"];
    });
    await harness.controller.check();

    expect(harness.states).toEqual([
      { kind: "checking" },
      { kind: "downloading", version: "0.4.1", percent: 0 },
      { kind: "failed", version: "0.4.1", message: "checksum mismatch" },
      { kind: "checking" },
      { kind: "downloading", version: "0.4.1", percent: 0 },
      { kind: "downloading", version: "0.4.1", percent: 42 },
      { kind: "ready", version: "0.4.1" },
    ]);
    expect(harness.dialogs).toEqual([]);
    expect(harness.events).toEqual([]);
  });

  test("a click with no release says Nyte is up to date", async () => {
    const harness = setup({ available: false });
    await harness.controller.click();

    expect(harness.dialogs).toMatchObject([{ message: "Nyte 0.4.0 is up to date" }]);
    expect(harness.states).toEqual([{ kind: "checking" }, { kind: "current" }]);
  });

  test("each check that reaches the feed records when it finished; one that can't doesn't", async () => {
    const harness = setup({ available: false });

    expect(harness.controller.checkedAt()).toBeUndefined();
    await harness.controller.check();
    const first = harness.controller.checkedAt();

    expect(first).toMatch(/^\d{4}-\d\d-\d\dT/u);

    const offline = setup({ unreachable: new Error("offline") });

    await offline.controller.check();
    expect(offline.controller.checkedAt()).toBeUndefined();
  });

  test("a check that can't reach the feed says why, and leaves no dialog", async () => {
    const harness = setup({ unreachable: new Error("getaddrinfo ENOTFOUND github.com\nstack") });
    await harness.controller.check();

    expect(harness.states).toEqual([
      { kind: "checking" },
      { kind: "unreachable", message: "getaddrinfo ENOTFOUND github.com" },
    ]);
    expect(harness.dialogs).toEqual([]);
  });

  test("a check while the update installs changes nothing", async () => {
    const preparing = Promise.withResolvers<void>();
    const harness = setup({
      prepare: () => {
        preparing.resolve();

        return new Promise(() => undefined);
      },
    });
    await harness.controller.check();
    void harness.controller.click();
    await preparing.promise;
    const before = harness.states.length;

    await harness.controller.check();

    expect(harness.states.at(-1)).toEqual({ kind: "installing", version: "0.4.1" });
    expect(harness.states).toHaveLength(before);
    expect(harness.checks()).toBe(1);
  });

  test("a click shares a running check, then offers the restart and prepares the update before installing", async () => {
    const harness = setup();
    await Promise.all([harness.controller.check(), harness.controller.click()]);

    expect(harness.checks()).toBe(1);
    expect(harness.dialogs).toMatchObject([
      {
        message: "Nyte 0.4.1 is ready to install",
        buttons: ["Restart to Update", "Later"],
        defaultId: 0,
      },
    ]);
    expect(harness.events).toEqual(["prepare", "install"]);
  });

  test("a relaunch asked for from the ready notice installs without a dialog", async () => {
    const harness = setup();

    await harness.controller.relaunch();
    expect(harness.events).toEqual([]);
    await harness.controller.check();
    await harness.controller.relaunch();
    expect(harness.dialogs).toEqual([]);
    expect(harness.events).toEqual(["prepare", "install"]);
  });

  test("running work is named as surviving the restart", async () => {
    const harness = setup();
    await harness.controller.check();
    harness.setActivity({ runs: 2, jobs: 1 });
    harness.setResponse(1);
    await harness.controller.click();

    expect(harness.checks()).toBe(1);
    expect(harness.dialogs).toMatchObject([
      {
        type: "info",
        detail: "Nyte restarts without stopping 2 running chats and 1 job.",
        defaultId: 0,
      },
    ]);
    expect(harness.events).toEqual([]);
  });

  test("a second click while installing neither asks again nor installs twice", async () => {
    const started = Promise.withResolvers<void>();
    const prepared = Promise.withResolvers<void>();
    const harness = setup({
      prepare: () => {
        started.resolve();

        return prepared.promise;
      },
    });

    await harness.controller.check();
    const first = harness.controller.click();
    await started.promise;
    await harness.controller.click();
    prepared.resolve();
    await first;

    expect(harness.dialogs).toHaveLength(1);
    expect(harness.states.at(-1)).toEqual({ kind: "installing", version: "0.4.1" });
    expect(harness.events).toEqual(["prepare", "install"]);
  });

  test("an update that can't be prepared says why and doesn't install", async () => {
    const harness = setup({ prepare: () => Promise.reject(new Error("no space left")) });
    await harness.controller.check();
    await harness.controller.click();

    expect(harness.events).toEqual(["prepare"]);
    expect(harness.controller.state()).toEqual({
      kind: "failed",
      version: "0.4.1",
      message: "no space left",
    });
  });

  test("an install that fails to start says why, and a later click installs", async () => {
    const harness = setup();

    await harness.controller.check();
    harness.setRestartFailure(new Error("ENOENT: the cached update was deleted"));
    await harness.controller.click();

    expect(harness.controller.state()).toEqual({
      kind: "failed",
      version: "0.4.1",
      message: "ENOENT: the cached update was deleted",
    });

    harness.setRestartFailure(undefined);
    await harness.controller.click();
    expect(harness.events).toEqual(["prepare", "prepare", "install"]);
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
    expect(harness.events).toEqual(["prepare", "install"]);

    harness.controller.callOff();
    harness.feed.version = "0.4.2";
    await harness.controller.check();
    await harness.controller.click();
    expect(harness.events).toEqual(["prepare", "install", "prepare", "install"]);
  });

  test("an update whose download has gone is downloaded again before it installs", async () => {
    const harness = setup();

    await harness.controller.check();
    harness.archives.clear();

    expect(harness.controller.downloaded()).toBe(false);
    await harness.controller.relaunch();
    expect(harness.events).toEqual([]);

    await harness.controller.click();
    expect(harness.downloads()).toBe(2);
    expect(harness.events).toEqual(["prepare", "install"]);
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
});
