import { attachmentUploadPath, uploadedFile } from "@nyte-ai/sdk/connect";
import type { Upload } from "@nyte-ai/sdk/connect";
import type { HostAnswer } from "../computers/host-http.ts";

export function attachmentUpload({
  url,
  put,
  discard,
}: {
  url: (path: string) => string;
  put: (url: string, file: string, signal: AbortSignal) => Promise<HostAnswer>;
  discard: (uri: string) => void;
}): Upload {
  return async ({ chat, file, signal }) => {
    const path = attachmentUploadPath({ chat, id: file.id, name: file.name });
    const kept = uploadedFile(await put(url(path), file.uri, signal));
    discard(file.uri);

    return kept;
  };
}
