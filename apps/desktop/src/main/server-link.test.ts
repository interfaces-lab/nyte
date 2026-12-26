import type { Connection } from "@nyte-ai/sdk/connect";
import type { StoreRunStatus } from "@nyte-ai/sdk/server";
import { expect, test } from "vitest";
import { readActivity } from "./server-link.ts";

test("the update check counts every chat whose run is going, queued and unresponsive ones too", async () => {
  const statuses: readonly StoreRunStatus[] = [
    "queued",
    "running",
    "unresponsive",
    "stopping",
    "completed",
  ];
  const events: Readonly<Record<string, unknown>> = {
    "chats.watch": { chats: statuses.map((status) => ({ id: status, status })) },
    "terminals.watch": { terminals: [] },
  };
  const stub = {
    async *watch(method: string) {
      yield events[method];
    },
  };

  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- it only watches
  await expect(readActivity(stub as unknown as Connection)).resolves.toEqual({ runs: 4, jobs: 0 });
});
