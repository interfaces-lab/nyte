import { skipToken, useQuery } from "@tanstack/react-query";
import type { SearchFrame, SearchInput, WorkspaceId } from "@nyte-ai/sdk";
import { keys } from "./query-client.ts";
import { filesFor } from "./files.ts";

async function searchWorkspace(workspace: WorkspaceId | undefined, input: SearchInput) {
  const matches: Extract<SearchFrame, { readonly kind: "match" }>[] = [];
  let truncated = false;

  for await (const frame of (await filesFor(workspace)).search(input)) {
    if (frame.kind === "match") matches.push(frame);

    if (frame.kind === "truncated") truncated = true;
  }

  return { matches, truncated };
}

export function useWorkspaceSearch(
  workspace: WorkspaceId | undefined,
  input: SearchInput | undefined,
) {
  return useQuery({
    queryKey: keys.workspaceSearch(workspace, input),
    queryFn: input === undefined ? skipToken : () => searchWorkspace(workspace, input),
    enabled: workspace !== undefined && input !== undefined && input.query.length > 0,
    staleTime: 0,
    refetchOnMount: true,
    gcTime: 0,
  });
}
