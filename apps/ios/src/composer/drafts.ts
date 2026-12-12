import type { Dispatch, SetStateAction } from "react";
import { useMMKVString } from "react-native-mmkv";
import { Type } from "typebox";
import { Value } from "typebox/value";
import type { IdChat } from "@nyte-ai/sdk/server";
import { beginTextEdit, draftAfterEdit, draftWithReturned } from "@nyte-ai/sdk/view";
import type { EditedMessage, TextEdit } from "@nyte-ai/sdk/view";
import { useHost } from "../computers/host-context.tsx";
import { parseStagedFiles } from "../media/staged-files.ts";
import type { StagedFile } from "../media/staged-files.ts";
import { parseStagedPhotos } from "../media/staged-photos.ts";
import type { StagedPhoto } from "../media/staged-photos.ts";
import type { KeyValue } from "../store/saved.ts";

function draftKey(chat: IdChat | undefined): string {
  return JSON.stringify(["draft", chat ?? "new"]);
}

function editKey(chat: IdChat): string {
  return JSON.stringify(["edit", chat]);
}

/** The composer's text for a chat, or for New Agent without one, kept in the active server's store. */
export function useChatDraft(chat?: IdChat): [string, Dispatch<SetStateAction<string>>] {
  const store = useHost().store;
  const [draft, save] = useMMKVString(draftKey(chat), store.data);

  const setDraft: Dispatch<SetStateAction<string>> = (next) => {
    save((previous) => {
      const value = typeof next === "function" ? next(previous ?? "") : next;

      return value === "" ? undefined : value;
    });
  };

  return [draft ?? "", setDraft];
}

/**
 * The message open for editing in `chat`'s composer, in its draft's place, kept beside the draft so
 * the transcript can open one and the composer shows it.
 */
export function useTextEdit(
  chat: IdChat | undefined,
): [TextEdit | undefined, (next: TextEdit | undefined) => void] {
  const store = useHost().store;
  const [text, save] = useMMKVString(chat === undefined ? "edit:none" : editKey(chat), store.data);
  const edit = chat === undefined ? undefined : parseTextEdit(text);

  return [edit, (next) => save(next === undefined ? undefined : JSON.stringify(next))];
}

/**
 * Opens `message` in `chat`'s composer. An edit already open closes first, its change joining the
 * draft.
 */
export function openTextEdit(records: KeyValue, chat: IdChat, message: EditedMessage): void {
  closeTextEdit(records, chat);
  records.set(editKey(chat), JSON.stringify(beginTextEdit(message)));
}

/** Closes the edit open in `chat`'s composer, if any, keeping its change in the draft. */
export function closeTextEdit(records: KeyValue, chat: IdChat): void {
  const open = parseTextEdit(records.getString(editKey(chat)));

  if (open === undefined) return;
  const key = draftKey(chat);
  const draft = draftAfterEdit(records.getString(key) ?? "", open);

  if (draft === "") records.remove(key);
  else records.set(key, draft);
  records.remove(editKey(chat));
}

/** Puts `text` back ahead of the draft of `chat`, or of New Agent's for none. */
export function returnToDraft(records: KeyValue, chat: IdChat | undefined, text: string): void {
  const key = draftKey(chat);
  const draft = draftWithReturned(records.getString(key) ?? "", text);

  if (draft !== "") records.set(key, draft);
}

const FileSchema = Type.Object({
  path: Type.String(),
  name: Type.String(),
  mime: Type.String(),
  size: Type.Number(),
});

const TextEditSchema = Type.Object({
  message: Type.Union([
    Type.Object({
      kind: Type.Literal("queued"),
      item: Type.Object({
        id: Type.TemplateLiteral("entry_${string}"),
        delivery: Type.Union([Type.Literal("steer"), Type.Literal("queue")]),
        text: Type.String(),
        files: Type.Optional(Type.Array(FileSchema)),
      }),
    }),
    Type.Object({
      kind: Type.Literal("sent"),
      entry: Type.TemplateLiteral("entry_${string}"),
      text: Type.String(),
      files: Type.Array(FileSchema),
    }),
  ]),
  text: Type.String(),
  kept: Type.Array(FileSchema),
  saving: Type.Boolean(),
});

function parseTextEdit(text: string | undefined): TextEdit | undefined {
  if (text === undefined) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }

  return Value.Check(TextEditSchema, value) ? value : undefined;
}

/** Changes a list of staged photos into the next one. */
export type PhotosUpdate = (current: readonly StagedPhoto[]) => readonly StagedPhoto[];

/**
 * The photos staged beside a draft, with their markup, kept in the active server's store next to
 * the text. Markup writes here too, so it reaches the composer after it unmounts.
 */
export function useStagedPhotos(chat?: IdChat) {
  const store = useHost().store;
  const [text, save] = useMMKVString(photosKey(chat), store.data);

  const update = (next: PhotosUpdate) => {
    save((previous) => {
      const photos = next(parseStagedPhotos(previous));

      return photos.length === 0 ? undefined : JSON.stringify(photos);
    });
  };

  return { photos: parseStagedPhotos(text), update };
}

/** Changes a list of staged files into the next one. */
export type FilesUpdate = (current: readonly StagedFile[]) => readonly StagedFile[];

/**
 * The files staged beside a draft, kept in the active server's store like its photos. The store
 * holds each file's name, type and the URI of this app's copy, never its bytes.
 */
export function useStagedFiles(chat?: IdChat) {
  const store = useHost().store;
  const [text, save] = useMMKVString(filesKey(chat), store.data);

  const update = (next: FilesUpdate) => {
    save((previous) => {
      const files = next(parseStagedFiles(previous));

      return files.length === 0 ? undefined : JSON.stringify(files);
    });
  };

  return { files: parseStagedFiles(text), update };
}

function filesKey(chat: IdChat | undefined): string {
  return JSON.stringify(["files", chat ?? "new"]);
}

function photosKey(chat: IdChat | undefined): string {
  return JSON.stringify(["photos", chat ?? "new"]);
}
