import { nyteAttach } from "../../modules/nyte-attach/src/nyte-attach.ts";
import type { ExportedVideo } from "../../modules/nyte-attach/src/nyte-attach.ts";
import { MAX_FILE_BYTES } from "./attachment-limits.ts";

export type { ExportedVideo };

export type ExportFailure = "too-large" | "cancelled" | "failed";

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

export function exportFailure(cause: unknown): ExportFailure {
  const code =
    typeof cause === "object" && cause !== null && "code" in cause ? cause.code : undefined;

  if (code === "ERR_VIDEO_TOO_LARGE") return "too-large";

  return code === "ERR_VIDEO_CANCELLED" ? "cancelled" : "failed";
}
