import { attachmentUploadPath, uploadedFile } from "@nyte-ai/sdk/connect";
import type { LocalFile, Upload } from "@nyte-ai/sdk/connect";
import { hostFileKey } from "../chat/reply-image-source.ts";
import type { HostAnswer } from "../computers/host-http.ts";

/** Keeps a successful photo upload visible before the outbox source is discarded. */
export function attachmentUpload({
  host,
  remember,
  url,
  put,
  discard,
}: {
  host: string;
  remember: (uri: string, key: string, name: string, size: number) => void;
  url: (path: string) => string;
  put: (url: string, file: string, signal: AbortSignal) => Promise<HostAnswer>;
  discard: (uri: string) => void;
}): Upload {
  const upload: Upload = async ({ chat, file, signal }) => {
    const path = attachmentUploadPath({ chat, id: file.id, name: file.name });
    const kept = uploadedFile(await put(url(path), file.uri, signal));
    if (kept.mime.startsWith("image/")) {
      remember(file.uri, hostFileKey([host, chat, kept.path]), kept.name, kept.size);
    }
    return kept;
  };
  return Object.assign(upload, { stored: (file: LocalFile) => discard(file.uri) });
}
