import { attachmentUploadPath, uploadedFile } from "@nyte-ai/sdk/connect";
import type { Upload } from "@nyte-ai/sdk/connect";
import type { HostAnswer } from "../computers/host-http.ts";

/**
 * The outbox's upload: a `PUT /api/attachments` of the file this app kept, at `url(path)` on the
 * server, as `serverUrl` makes it. `put` sends it on the route this iPhone uses, as `hostUpload`
 * does, and `discard` deletes this app's copy, as `discardAttachment` does, once the server keeps
 * it, since the message then names the server's copy. A refusal rejects with the server's
 * `ServerError`; any other rejection means the server wasn't reached, and the outbox tries again.
 */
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
