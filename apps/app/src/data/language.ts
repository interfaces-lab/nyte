import type { WorkspaceId } from "@nyte-ai/schema";
import type { LanguageApi } from "@nyte-ai/sdk";
import { available, connected } from "./connection.ts";

export async function languageFor(workspace: WorkspaceId): Promise<LanguageApi> {
  return available(await (await connected()).workspace(workspace).language());
}
