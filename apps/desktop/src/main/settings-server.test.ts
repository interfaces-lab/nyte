import { chmod, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "vitest";
import { temporaryFolder } from "../../test/temporary-folder.ts";
import { serverForSettings } from "./settings-server.ts";

test("Restart and Stop ask again in their own words before unsaved text is lost", async () => {
  const nyteHome = temporaryFolder("nyte-settings-server-");
  const nyte = join(nyteHome, "nyte");

  await writeFile(
    nyte,
    '#!/bin/sh\ncase "$*" in *--if-kept) echo "  Server reported can\'t keep it" >&2; exit 3 ;; esac\n',
  );
  await chmod(nyte, 0o755);
  const log: string[] = [];
  let agrees = true;
  const server = serverForSettings({
    command: async () => ({ nyte, nyteHome, node: "node" }),
    updating: {
      state: () => ({ kind: "current" }),
      restart: async (mayLose) => {
        await mayLose("lost by restart");
      },
    },
    mayInterrupt: async (interruption) => {
      log.push(`ask to ${interruption}`);

      return agrees;
    },
    mayLose: async (confirm, question) => log.push(`${confirm}: ${question}`) > 0,
    start: async () => undefined,
    changed: () => log.push("changed"),
  });

  await server.restart(null);
  await server.stop(null);
  agrees = false;
  await server.stop(null);
  expect(log).toEqual([
    "ask to restart",
    "Restart Server: lost by restart",
    "changed",
    "ask to stop",
    "Stop Server: The server can't keep it. That text will be lost.",
    "changed",
    "ask to stop",
  ]);
});
