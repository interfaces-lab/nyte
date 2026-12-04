import type { WorkspaceId } from "@nyte-ai/sdk";
import type { ClientConnection } from "@nyte-ai/sdk/client";
// oxlint-disable-next-line nyte-code/no-cross-package-relative-imports -- Expo autolinks local modules from modules/, and the app imports them by path
import { quickLook } from "../../modules/nyte-quick-look/src/nyte-quick-look.ts";

export const canQuickLook = quickLook !== null;

/** Streams the file at `path` in `workspace` from the host into a local copy and shows it in Quick Look. Resolves once it closes. */
export async function quickLookHostFile(
  client: ClientConnection,
  workspace: WorkspaceId,
  path: string,
): Promise<void> {
  if (quickLook === null) throw new Error("Quick Look needs a newer build of this app.");
  const files = await client.workspace(workspace).files();

  if (files.kind !== "available") throw new Error(files.reason);
  const reader = await files.api.bytes(path);
  const local = quickLook.createFile(path.split("/").findLast(Boolean) ?? path);

  for await (const chunk of reader.chunks()) await quickLook.appendFile(local, chunk);

  await quickLook.preview(local);
}
