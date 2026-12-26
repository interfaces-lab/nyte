import type { Connection } from "@nyte-ai/sdk/connect";
import type { IdPush } from "@nyte-ai/sdk/server";
import { actionFailureMessage, openPullRequest, pushForPullRequest } from "@nyte-ai/sdk/view";
import type { GitActionResult } from "@nyte-ai/sdk/view";

export async function createPullRequest(
  connection: Pick<Connection, "call" | "supports">,
  {
    folder,
    branch,
    remote,
    draft,
    push,
  }: {
    readonly folder: string;
    readonly branch: string;
    readonly remote: string;
    readonly draft: boolean;
    readonly push: IdPush;
  },
): Promise<GitActionResult> {
  const pushed = await pushForPullRequest(connection, { folder, branch, remote, id: push });

  if (pushed.tone === "error") return pushed;

  return openPullRequest(connection, { folder, branch, ...(draft ? { draft } : {}) }).catch(
    actionFailureMessage,
  );
}
