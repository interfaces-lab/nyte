// oxlint-disable-next-line nyte-code/no-cross-package-relative-imports -- Expo autolinks local modules from modules/, and the app imports them by path
import { quickLook } from "../../modules/nyte-quick-look/src/nyte-quick-look.ts";

export const canPickFiles = quickLook !== null;

/**
 * Shows the Files picker for up to `limit` images and resolves with their local copies, or none when
 * cancelled. A picked image is staged like a photo, so the same size limit holds.
 */
export async function pickImageFiles(limit: number): Promise<readonly string[]> {
  if (quickLook === null) throw new Error("Attaching from Files needs a newer build of this app.");

  return (await quickLook.pickFiles(limit, ["public.image"])).map((file) => file.uri);
}
