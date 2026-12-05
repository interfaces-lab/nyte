// oxlint-disable-next-line nyte-code/no-cross-package-relative-imports -- Expo autolinks local modules from modules/, and the app imports them by path
import { nyteAttach } from "../../modules/nyte-attach/src/nyte-attach.ts";
// oxlint-disable-next-line nyte-code/no-cross-package-relative-imports -- Expo autolinks local modules from modules/, and the app imports them by path
import type { ExportedVideo } from "../../modules/nyte-attach/src/nyte-attach.ts";
import { MAX_FILE_BYTES } from "./attachment-limits.ts";

export type { ExportedVideo };

/** How a video export ended when it didn't: too large even at the lowest quality, or cancelled. */
export type ExportFailure = "too-large" | "cancelled" | "failed";

/**
 * Makes a Photos video (`ph://` id) or a kept video file fit the upload limit, reporting progress
 * from 0 to 1. It resolves with the copy to stage, in an attachment folder of its own, and
 * `cancelVideoExport(job)` stops it.
 */
export async function exportVideo(
  job: string,
  uri: string,
  onProgress: (progress: number) => void,
): Promise<ExportedVideo> {
  const subscription = nyteAttach.addListener("onVideoProgress", (event) => {
    if (event.job === job) onProgress(event.progress);
  });

  try {
    return await nyteAttach.exportVideo(job, uri, MAX_FILE_BYTES);
  } finally {
    subscription.remove();
  }
}

export function cancelVideoExport(job: string): void {
  nyteAttach.cancelVideoExport(job);
}

/** Why `exportVideo` rejected. */
export function exportFailure(cause: unknown): ExportFailure {
  const code =
    typeof cause === "object" && cause !== null && "code" in cause ? cause.code : undefined;

  if (code === "ERR_VIDEO_TOO_LARGE") return "too-large";

  return code === "ERR_VIDEO_CANCELLED" ? "cancelled" : "failed";
}
