// oxlint-disable-next-line nyte-code/no-cross-package-relative-imports -- Expo autolinks local modules from modules/, and the app imports them by path
import { quickLook } from "../../modules/nyte-quick-look/src/nyte-quick-look.ts";

/**
 * Shows the Files picker for up to `limit` images and resolves with their local copies, or none when
 * cancelled. A picked image is staged like a photo, so the same size limit holds.
 */
export async function pickImageFiles(limit: number): Promise<readonly string[]> {
  return quickLook.pickFiles(limit);
}
