import { expect, test } from "vitest";
import { restartToUpdate, shellUpdates } from "./shell-updates.ts";
import type { StagedBuild } from "./staged-build.ts";

const STAGED: StagedBuild = {
  version: "0.4.3-nightly.20261219",
  app: "/Users/me/.nyte/updates/nyte-0.4.3/Nyte.app",
  builtAt: "2026-12-19T20:30:44.000Z",
  source: { commit: "abc1234", dirty: false },
  parts: ["app"],
};

test("a staged build shows beside the feed's state and never makes it ready", () => {
  const shown = shellUpdates({
    version: "0.4.2",
    channel: "nightly",
    state: { kind: "current" },
    unavailable: "NYTE_OFFLINE is set.",
    checkedAt: undefined,
    staged: STAGED,
  });

  expect(shown).toEqual({
    version: "0.4.2",
    channel: "nightly",
    state: { kind: "current" },
    unavailable: "NYTE_OFFLINE is set.",
    staged: {
      version: "0.4.3-nightly.20261219",
      builtAt: "2026-12-19T20:30:44.000Z",
      source: { commit: "abc1234", dirty: false },
      parts: ["app"],
    },
  });
});

test("Restart to Update takes the staged build ahead of a ready download, without the updater", async () => {
  const calls: string[] = [];
  const restart = (staged: StagedBuild | undefined, ready: boolean) =>
    restartToUpdate({
      staged: () => staged,
      installStaged: (build) => calls.push(`swap ${build.version}`),
      feedReady: () => ready,
      restartIntoFeed: async () => {
        calls.push("quitAndInstall");
      },
    });

  expect(await restart(STAGED, true)).toBe("staged");
  expect(calls).toEqual(["swap 0.4.3-nightly.20261219"]);
  expect(await restart(undefined, true)).toBe("feed");
  expect(await restart(undefined, false)).toBe("nothing");
  expect(calls).toEqual(["swap 0.4.3-nightly.20261219", "quitAndInstall"]);
});
