import { quickLook } from "../../modules/nyte-quick-look/src/nyte-quick-look.ts";

/** A file the Files picker copied into this app. */
export type PickedFile = Awaited<ReturnType<typeof quickLook.pickFiles>>[number];

/**
 * Shows the Files picker for up to `limit` files of any type and resolves with the app's own copies,
 * or none when cancelled. A copy stays until `discardAttachment` removes it.
 */
export async function pickFiles(limit: number): Promise<readonly PickedFile[]> {
  return quickLook.pickFiles(limit);
}

/**
 * Deletes an attachment this app kept: a Files pick, a paste or drop, an exported video or a
 * prepared photo. Once a message is queued its files belong to the outbox, which deletes each copy
 * once the server keeps it.
 */
export function discardAttachment(uri: string): void {
  quickLook.removePickedFile(uri);
}
