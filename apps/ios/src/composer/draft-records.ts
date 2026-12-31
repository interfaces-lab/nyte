import { Type } from "typebox";
import type { Static } from "typebox";
import { Value } from "typebox/value";
import type { Connection } from "@nyte-ai/sdk/connect";
import type {
  ChatsWithdrawn,
  IdChat,
  IdEntry,
  StoreFile,
  StoreThinking,
} from "@nyte-ai/sdk/server";
import { draftWithReturned, takenBack } from "@nyte-ai/sdk/view";
import { imageExtension } from "../chat/reply-image-source.ts";
import { parseStagedFiles } from "../media/staged-files.ts";
import type { StagedFile } from "../media/staged-files.ts";
import { parseJson } from "../store/saved.ts";
import type { KeyValue } from "../store/saved.ts";

/** The model selection for New chat. */
export const START_KEY = JSON.stringify(["start", "new"]);

/** Thinking levels come from the connected server. */
export const ThinkingSchema = Type.Unsafe<StoreThinking>(Type.String());

const StartChoiceSchema = Type.Object({
  model: Type.Optional(Type.Object({ provider: Type.String(), id: Type.String() })),
  thinking: Type.Optional(ThinkingSchema),
});

/** A model and thinking level selected before the first send. */
export type StartChoice = Static<typeof StartChoiceSchema>;

/** Reads the saved model selection for New chat. */
export function parseStartChoice(text: string | undefined): StartChoice | undefined {
  const value = text === undefined ? undefined : parseJson(text);

  return Value.Check(StartChoiceSchema, value) ? value : undefined;
}

/** Identifies the message field for a chat or New chat. */
export function draftKey(chat: IdChat | undefined): string {
  return JSON.stringify(["draft", chat ?? "new"]);
}

/** Identifies the attachment strip for a chat or New chat. */
export function stagedKey(kind: "photos" | "files", chat: IdChat | undefined): string {
  return JSON.stringify([kind, chat ?? "new"]);
}

/** Transfers a refused message back to its draft before releasing the outbox entry. */
export function moveRefusedToDraft(
  records: KeyValue,
  outbox: Pick<Connection["outbox"], "get" | "discard">,
  entry: IdEntry,
  preview: (chat: IdChat, file: StoreFile) => string | null,
): "chat" | "new" | "gone" {
  const message = outbox.get().find((candidate) => candidate.id === entry);
  if (message?.state !== "refused") return "gone";
  const chat = message.create === undefined ? message.chat : undefined;
  const files = message.files?.map((item): StagedFile => {
    if (item.kind === "uploaded") {
      const { file } = item;
      const poster = file.mime.startsWith("image/") ? preview(message.chat, file) : null;
      return {
        ...file,
        id: crypto.randomUUID(),
        ...(chat === undefined ? { uploadChat: message.chat } : {}),
        ...(poster === null ? {} : { poster }),
      };
    }
    const { id, name, uri } = item;
    if (!imageExtension(name)) return { id, name, uri, mime: "application/octet-stream" };
    const ext = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
    const subtype = ext === "jpg" ? "jpeg" : ext === "tif" ? "tiff" : ext;
    return { id, name, uri, mime: `image/${subtype}`, poster: uri };
  });
  restoreDraft(records, chat, message.text, files);
  outbox.discard(entry);
  return chat === undefined ? "new" : "chat";
}

/** Restores returned server files without uploading them again. */
export function returnToDraft(
  records: KeyValue,
  chat: IdChat | undefined,
  back: { readonly text: string; readonly files?: readonly StoreFile[] },
): void {
  const files = back.files?.map((file) => ({ id: crypto.randomUUID(), ...file }));
  restoreDraft(records, chat, back.text, files);
}

function restoreDraft(
  records: KeyValue,
  chat: IdChat | undefined,
  text: string,
  returned: readonly StagedFile[] | undefined,
): void {
  const key = draftKey(chat);
  const draft = draftWithReturned(records.getString(key) ?? "", text);

  if (draft !== "") records.set(key, draft);

  if (returned === undefined || returned.length === 0) return;
  const files = stagedKey("files", chat);
  records.set(files, JSON.stringify([...returned, ...parseStagedFiles(records.getString(files))]));
}

function returnedKey(chat: IdChat): string {
  return JSON.stringify(["returned", chat]);
}

const ReturnedSchema = Type.Array(Type.String());

/** Puts messages a Stop took out of the chat back in the composer, each one once. */
export function takeBack(
  connection: { readonly outbox: Pick<Connection["outbox"], "discard"> },
  records: KeyValue,
  chat: IdChat,
  messages: readonly ChatsWithdrawn[],
): void {
  const saved = parseJson(records.getString(returnedKey(chat)) ?? "[]");
  const returned = Value.Check(ReturnedSchema, saved) ? saved : [];
  const fresh = messages.filter(({ id }) => !returned.includes(id));
  const back = takenBack(fresh);

  if (back === undefined) return;
  const ids = fresh.map(({ id }) => id);

  for (const id of ids) connection.outbox.discard(id);
  returnToDraft(records, chat, back);
  records.set(returnedKey(chat), JSON.stringify([...returned, ...ids]));
}
