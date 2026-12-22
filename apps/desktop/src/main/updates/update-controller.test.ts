import type { ServerActivity, UpdateState } from "../../shared/update-state.ts";
import type { MessageBoxOptions } from "electron";
import { describe, expect, test } from "vitest";
import { createUpdateController } from "./update-controller.ts";

function setup({
  available = true,
  unreachable,
  cleanup = async () => undefined,
}: { available?: boolean; unreachable?: Error; cleanup?: () => Promise<void> } = {}) {
  let activity: ServerActivity = { runs: 0, jobs: 0 };
  let download = async (): Promise<string[]> => ["verified.zip"];
  let response = 0;
  const states: UpdateState[] = [];
  const dialogs: MessageBoxOptions[] = [];
  const events: string[] = [];
  const logs: string[] = [];
  let checks = 0;

  const info = {
    version: "0.4.1",
    files: [],
    path: "Nyte.zip",
    sha512: "test",
    releaseDate: "2026-09-04",
  };

  const controller = createUpdateController({
    updater: {
      checkForUpdates: async () => {
        checks++;
        if (unreachable !== undefined) throw unreachable;

        return { isUpdateAvailable: available, updateInfo: info, versionInfo: info };
      },
      downloadUpdate: () => download(),
      quitAndInstall: () => {
        events.push("install");
      },
    },
    currentVersion: "0.4.0",
    activity: async () => activity,
    confirmQuit: () => true,
    beforeInstall: async () => {
      events.push("cleanup");
      await cleanup();
    },
    cleanupTimeoutMs: 5,
    publish: (state) => {
      states.push(state);
    },
    message: async (options) => {
      dialogs.push(options);

      return { response };
    },
    log: (event) => {
      logs.push(event);
    },
    exists: () => true,
  });

  return {
    controller,
    states,
    dialogs,
    events,
    logs,
    checks: () => checks,
    setActivity: (next: ServerActivity) => {
      activity = next;
    },
    setDownload: (next: () => Promise<string[]>) => {
      download = next;
    },
    setResponse: (next: number) => {
      response = next;
    },
  };
}

describe("desktop updates", () => {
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
    const cleaning = Promise.withResolvers<void>();
    const harness = setup({
      cleanup: () => {
        cleaning.resolve();

        return new Promise(() => undefined);
      },
    });
    await harness.controller.check();
    void harness.controller.click();
    await cleaning.promise;
    const before = harness.states.length;

    await harness.controller.check();

    expect(harness.states.at(-1)).toEqual({ kind: "installing", version: "0.4.1" });
    expect(harness.states).toHaveLength(before);
    expect(harness.checks()).toBe(1);
  });

  test("a click shares a running check, then offers the restart and cleans up before installing", async () => {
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
    expect(harness.events).toEqual(["cleanup", "install"]);
  });

  test("a relaunch asked for from the ready notice installs without a dialog", async () => {
    const harness = setup();

    await harness.controller.relaunch();
    expect(harness.events).toEqual([]);
    await harness.controller.check();
    await harness.controller.relaunch();
    expect(harness.dialogs).toEqual([]);
    expect(harness.events).toEqual(["cleanup", "install"]);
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
    let cleaning = (): void => undefined;

    const cleanupStarted = new Promise<void>((resolve) => {
      cleaning = resolve;
    });

    const harness = setup({
      cleanup: () => {
        cleaning();

        return new Promise(() => undefined);
      },
    });

    await harness.controller.check();
    const first = harness.controller.click();
    await cleanupStarted;
    await harness.controller.click();
    await first;

    expect(harness.dialogs).toHaveLength(1);
    expect(harness.states.at(-1)).toEqual({ kind: "installing", version: "0.4.1" });
    expect(harness.events).toEqual(["cleanup", "install"]);
    expect(harness.logs).toContain("relaunch-cleanup-timed-out");
  });

  test("a failed cleanup still installs", async () => {
    const harness = setup({ cleanup: () => Promise.reject(new Error("close failed")) });
    await harness.controller.check();
    await harness.controller.click();

    expect(harness.events).toEqual(["cleanup", "install"]);
    expect(harness.logs).toContain("relaunch-cleanup-failed");
  });
});
