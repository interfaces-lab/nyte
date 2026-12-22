import { errorCodes, ServerError } from "../server/client.ts";
import type { IdChat, StoreFile } from "../server/client.ts";

export type UploadFile = (file: File) => Promise<StoreFile>;

export interface AttachmentUpload {
  readonly chat: IdChat;
  readonly id: string;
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

export function attachmentUploadPath(upload: AttachmentUpload): string {
  const query = new URLSearchParams({ chat: upload.chat, id: upload.id, name: upload.name });

  return `/api/attachments?${query.toString()}`;
}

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

export function attachmentUrl(chat: IdChat, path: string): string {
  return `/api/attachments?${new URLSearchParams({ chat, path }).toString()}`;
}
