import { useState } from "react";
import { Alert } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { randomUUID } from "expo-crypto";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { WorkspaceRepository } from "@nyte-ai/sdk/server";
import { pullRequestBlocker, pullRequestPushBlocker } from "@nyte-ai/sdk/view";
import type { GitActionResult } from "@nyte-ai/sdk/view";
import { haptic } from "../ui/haptics.ts";
import { toast } from "../ui/toast.tsx";
import { createPullRequest } from "./create-pull-request.ts";

const PENDING_CHECKS_EVERY_MS = 15_000;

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

  const refs = useQuery({
    queryKey: ["git-refs", folder, repository],
    enabled: folder !== undefined && repository !== undefined && refusal === undefined,
    queryFn: ({ signal }) => connection.call("git.refs", { folder: folder ?? "" }, { signal }),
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
  const remote = github.repository?.remote;

  if (remote === undefined || refs.isPending) return { kind: "hidden" };

  const pushBlocker =
    refs.data === undefined ? undefined : pullRequestPushBlocker(refs.data, remote);

  if (pushBlocker !== undefined) return { kind: "blocked", reason: pushBlocker };

  const create = async (draft: boolean) => {
    setCreating(true);
    const result = await createPullRequest(connection, {
      folder,
      branch,
      remote,
      draft,
      push: `push_${randomUUID()}`,
    });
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
