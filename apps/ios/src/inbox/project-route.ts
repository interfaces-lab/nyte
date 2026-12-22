import type { IdWorkspace } from "@nyte-ai/sdk/server";

export function parseWorkspaceId(raw: string | undefined): IdWorkspace | undefined {
  const id = raw?.trim();

  return id === undefined || id === "" ? undefined : id;
}
