import { useSyncExternalStore } from "react";
import type { WorkspaceId } from "@nyte-ai/sdk";
import type { HostClient } from "@nyte-ai/sdk/client";
// oxlint-disable-next-line nyte-code/no-cross-package-relative-imports -- Expo autolinks local modules from modules/, and the app imports them by path
import { quickLook } from "../../modules/nyte-quick-look/src/nyte-quick-look.ts";
import { currentQuickLookJob, runQuickLookJob, subscribeQuickLookJob } from "./quick-look-job.ts";
import type { QuickLookJob, QuickLookOutcome } from "./quick-look-job.ts";

/** The file Quick Look is fetching or showing, or undefined while it is idle. */
export function useQuickLookJob(): QuickLookJob | undefined {
  return useSyncExternalStore(subscribeQuickLookJob, currentQuickLookJob);
}

/**
 * Streams the file at `path` in `workspace` from the host into a local copy and shows it in Quick
 * Look. Resolves once it closes. A second call while a file loads or shows starts nothing and
 * resolves `busy`. `owner` names the view that asked, so only it shows the file busy.
 */
export function quickLookHostFile(
  client: HostClient,
  workspace: WorkspaceId,
  path: string,
  owner = "files",
): Promise<QuickLookOutcome> {
  return runQuickLookJob({
    owner,
    path,
    load: async () => {
      const files = await client.workspace(workspace).files();

      if (files.kind !== "available") throw new Error(files.reason);
      const reader = await files.api.bytes(path);
      const local = quickLook.createFile(path.split("/").findLast(Boolean) ?? path);

      for await (const chunk of reader.chunks()) await quickLook.appendFile(local, chunk);

      return local;
    },
    show: (local) => quickLook.preview(local),
  });
}
