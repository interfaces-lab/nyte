// oxlint-disable-next-line nyte-code/no-cross-package-relative-imports -- Expo autolinks local modules from modules/, and the app imports them by path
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

/** The bytes of a file `pickFiles` copied. */
export async function readAttachment(uri: string): Promise<Uint8Array> {
  return quickLook.readPickedFile(uri);
}

/** Deletes a file `pickFiles` copied, once its attachment is sent or removed. */
export function discardAttachment(uri: string): void {
  quickLook.removePickedFile(uri);
}
