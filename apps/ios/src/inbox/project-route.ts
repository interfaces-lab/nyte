import { WorkspaceIdSchema } from "@nyte-ai/schema";
import type { WorkspaceId } from "@nyte-ai/sdk";

export function parseWorkspaceId(raw: string | undefined): WorkspaceId | undefined {
  const result = WorkspaceIdSchema["~standard"].validate(raw);

  return result instanceof Promise || result.issues !== undefined ? undefined : result.value;
}
