import { errorCodes, ServerError } from "../server/client.ts";
import type { IdChat, StoreFile } from "../server/client.ts";

/**
 * Puts one file on the server's host; the path it answers is what `chats.send` names.
 *
 * @see {@linkcode attachmentUploader}
 */
export type UploadFile = (file: File) => Promise<StoreFile>;

/**
 * One file to put under a chat with {@linkcode attachmentUploadPath}.
 */
export interface AttachmentUpload {
  /** The chat the file goes under; it doesn't have to exist yet. */
  readonly chat: IdChat;
  /**
   * A lowercase UUID naming this upload. Putting the same file again under the same id answers
   * the file already there, so a retried upload doesn't make a second copy.
   */
  readonly id: string;
  /** The file's name, without a folder. */
  readonly name: string;
}

function landedFile(body: unknown): StoreFile | undefined {
  return typeof body === "object" &&
    body !== null &&
    "path" in body &&
    typeof body.path === "string" &&
    "name" in body &&
    typeof body.name === "string" &&
    "mime" in body &&
    typeof body.mime === "string" &&
    "size" in body &&
    typeof body.size === "number"
    ? { path: body.path, name: body.name, mime: body.mime, size: body.size }
    : undefined;
}

function refusal(body: unknown): string | undefined {
  return typeof body === "object" &&
    body !== null &&
    "message" in body &&
    typeof body.message === "string"
    ? body.message
    : undefined;
}

function refusalCode(body: unknown): ServerError["code"] {
  const code = typeof body === "object" && body !== null && "code" in body ? body.code : undefined;

  return errorCodes.find((known) => known === code) ?? "internal";
}

/**
 * The path, under the server's address, that a `PUT` of the file's bytes goes to.
 *
 * @example
 * ```ts
 * const url = `https://studio.tailnet.ts.net${attachmentUploadPath({ chat, id: crypto.randomUUID(), name })}`;
 * ```
 * @see {@linkcode uploadedFile} reads the answer.
 */
export function attachmentUploadPath(upload: AttachmentUpload): string {
  const query = new URLSearchParams({ chat: upload.chat, id: upload.id, name: upload.name });

  return `/api/attachments?${query.toString()}`;
}

/**
 * Reads the server's answer to a `PUT` at {@linkcode attachmentUploadPath}: the file it kept,
 * whose path `chats.send` and `chats.edit` name.
 *
 * @param answer The response's HTTP status and its body parsed as JSON, or `undefined` when it wasn't JSON.
 * @throws {ServerError} with the server's code and message when it refused the upload.
 */
export function uploadedFile(answer: {
  readonly status: number;
  readonly body: unknown;
}): StoreFile {
  const landed = answer.status >= 200 && answer.status < 300 ? landedFile(answer.body) : undefined;

  if (landed !== undefined) return landed;

  throw new ServerError(
    refusalCode(answer.body),
    refusal(answer.body) ?? `The server answered ${String(answer.status)}.`,
  );
}

/**
 * `PUT /api/attachments` on the page's own server: the server keeps the bytes under the chat and
 * answers the file.
 *
 * @param put The `fetch` to send with; its URLs are relative to the page.
 */
export function attachmentUploader(chat: IdChat, put: typeof fetch = fetch): UploadFile {
  return async (file) => {
    const response = await put(
      attachmentUploadPath({ chat, id: crypto.randomUUID(), name: file.name }),
      { method: "PUT", body: file },
    );
    const body: unknown = await response.json().catch(() => undefined);

    return uploadedFile({ status: response.status, body });
  };
}

/**
 * `GET /api/attachments`: the path, under the server's address, of the bytes of a file a message
 * in the chat carries.
 */
export function attachmentUrl(chat: IdChat, path: string): string {
  return `/api/attachments?${new URLSearchParams({ chat, path }).toString()}`;
}
