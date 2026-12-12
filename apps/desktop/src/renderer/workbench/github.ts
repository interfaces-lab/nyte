import { useEffect, useState } from "react";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { WorkspaceGitHub } from "@nyte-ai/sdk/server";
import { useRead, useRefreshCount } from "./git.ts";
import type { Read } from "./git.ts";

const PENDING_CHECKS_EVERY_MS = 15_000;

/**
 * The old `useGitHubState`: `github.status` for the folder, read again whenever `branch` changes or
 * `refreshVcs` runs for the folder, and every 15 seconds while one of the pull request's checks is
 * pending.
 */
export function useGitHubStatus(
  connection: Connection | undefined,
  folder: string | undefined,
  branch: string,
): Read<WorkspaceGitHub> {
  const refresh = useRefreshCount(folder);
  const [tick, setTick] = useState(0);

  const key =
    connection === undefined || folder === undefined
      ? undefined
      : [folder, branch, String(refresh), String(tick)].join("\u0000");

  const status = useRead(key, async () => {
    if (connection === undefined || folder === undefined) throw new Error("No folder to read");

    return connection.call("github.status", { folder });
  });

  const pending =
    status.data?.pull_request?.checks.some((check) => check.state === "pending") === true;

  // oxlint-disable-next-line nyte-code/no-direct-effect -- Polls the server while a check is pending, as the old query's refetchInterval did; each read re-arms it.
  useEffect(() => {
    if (!pending || key === undefined) return undefined;
    const timer = setTimeout(() => setTick((count) => count + 1), PENDING_CHECKS_EVERY_MS);

    return () => clearTimeout(timer);
  }, [pending, key]);

  return status;
}
