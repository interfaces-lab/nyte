import { useState } from "react";
import { Alert } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { randomUUID } from "expo-crypto";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { WorkspaceRepository } from "@nyte-ai/sdk/server";
import {
  actionFailureMessage,
  openPullRequest,
  pullRequestBlocker,
  pushBranch,
} from "@nyte-ai/sdk/view";
import type { GitActionResult } from "@nyte-ai/sdk/view";
import { haptic } from "../ui/haptics.ts";
import { toast } from "../ui/toast.tsx";

const PENDING_CHECKS_EVERY_MS = 15_000;

/**
 * Changed Files' pull request item: hidden until `github.status` answers, disabled with the reason
 * the desktop gives when `gh` or the branch can't open one, the open pull request when the branch
 * has one, else Create Pull Request.
 */
export type PullRequestAction =
  | { readonly kind: "hidden" }
  | { readonly kind: "blocked"; readonly reason: string }
  | { readonly kind: "busy" }
  | { readonly kind: "open"; readonly label: string; readonly url: string }
  | { readonly kind: "ready"; readonly create: () => void };

function branchBlocker(repository: WorkspaceRepository): string | undefined {
  if (repository.branch === undefined || repository.branch === "") {
    return "HEAD is detached, so there is no branch";
  }

  return repository.head === undefined ? "This branch has no commits yet" : undefined;
}

/**
 * The folder's GitHub pull request, read again when the branch moves and every 15 seconds while one
 * of its checks is pending. Creating one pushes the branch first, as the desktop does.
 */
export function usePullRequest({
  connection,
  folder,
  repository,
  refusal,
  openUrl,
}: {
  connection: Connection;
  folder: string | undefined;
  repository: WorkspaceRepository | undefined;
  refusal: string | undefined;
  openUrl: (url: string) => void;
}): PullRequestAction {
  const [creating, setCreating] = useState(false);
  const branch = repository?.branch ?? "";

  const status = useQuery({
    queryKey: ["github-status", folder, branch, repository?.head],
    enabled: folder !== undefined && repository !== undefined && refusal === undefined,
    queryFn: ({ signal }) => connection.call("github.status", { folder: folder ?? "" }, { signal }),
    refetchInterval: (query) =>
      query.state.data?.pull_request?.checks.some((check) => check.state === "pending") === true
        ? PENDING_CHECKS_EVERY_MS
        : false,
  });

  const github = status.data;

  if (folder === undefined || repository === undefined || github === undefined) {
    return { kind: "hidden" };
  }

  if (creating) return { kind: "busy" };

  const pullRequest = github.pull_request;

  if (pullRequest?.state === "open") {
    return {
      kind: "open",
      label: `Open Pull Request #${String(pullRequest.number)}`,
      url: pullRequest.url,
    };
  }

  const blocker = pullRequestBlocker(github) ?? branchBlocker(repository);

  if (blocker !== undefined) return { kind: "blocked", reason: blocker };

  const create = async (draft: boolean) => {
    setCreating(true);
    const result = await createPullRequest(connection, folder, draft);
    setCreating(false);
    void status.refetch();
    showResult(result, openUrl);
  };

  return {
    kind: "ready",
    create: () =>
      Alert.alert(
        "Create Pull Request?",
        `Pushes ${branch} to its remote and opens a pull request on GitHub, titled from its commits.`,
        [
          { text: "Cancel", style: "cancel" },
          { text: "Create Draft", onPress: () => void create(true) },
          { text: "Create", isPreferred: true, onPress: () => void create(false) },
        ],
      ),
  };
}

async function createPullRequest(
  connection: Connection,
  folder: string,
  draft: boolean,
): Promise<GitActionResult> {
  const pushed = await pushBranch(connection, folder, `push_${randomUUID()}`);

  if (pushed.tone === "error") return pushed;

  return openPullRequest(connection, folder, draft ? { draft } : {}).catch(actionFailureMessage);
}

function showResult(result: GitActionResult, openUrl: (url: string) => void): void {
  if (result.tone === "error") {
    haptic("error");
    toast.error(result.text, result.detail);

    return;
  }

  haptic("success");
  const { url } = result;

  Alert.alert(
    result.text,
    undefined,
    url === undefined
      ? [{ text: "OK" }]
      : [
          { text: "OK", style: "cancel" },
          { text: "Open on GitHub", isPreferred: true, onPress: () => openUrl(url) },
        ],
  );
}
