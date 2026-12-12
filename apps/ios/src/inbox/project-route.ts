import type { IdWorkspace } from "@nyte-ai/sdk/server";

/** A folder route's id, or `undefined` when the route has none. */
export function parseWorkspaceId(raw: string | undefined): IdWorkspace | undefined {
  const id = raw?.trim();

  return id === undefined || id === "" ? undefined : id;
}
