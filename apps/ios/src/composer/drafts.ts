import type { Dispatch, SetStateAction } from "react";
import { useMMKVString } from "react-native-mmkv";
import { Type } from "typebox";
import type { Static } from "typebox";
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

export function useTextEdit(
  chat: IdChat | undefined,
): [TextEdit | undefined, (next: TextEdit | undefined) => void] {
  const store = useHost().store;
  const [text, save] = useMMKVString(chat === undefined ? "edit:none" : editKey(chat), store.data);
  const edit = chat === undefined ? undefined : parseTextEdit(text);

  return [edit, (next) => save(next === undefined ? undefined : JSON.stringify(next))];
}

export function openTextEdit(records: KeyValue, chat: IdChat, message: EditedMessage): void {
  closeTextEdit(records, chat);
  records.set(editKey(chat), JSON.stringify(beginTextEdit(message)));
}

export function closeTextEdit(records: KeyValue, chat: IdChat): void {
  const open = parseTextEdit(records.getString(editKey(chat)));

  if (open === undefined) return;
  const key = draftKey(chat);
  const draft = draftAfterEdit(records.getString(key) ?? "", open);

  if (draft === "") records.remove(key);
  else records.set(key, draft);
  records.remove(editKey(chat));
}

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

const START_KEY = JSON.stringify(["start", "new"]);

const StartChoiceSchema = Type.Object({
  model: Type.Object({ provider: Type.String(), id: Type.String() }),
  thinking: Type.Enum(["off", "minimal", "low", "medium", "high", "xhigh", "max"]),
});

type StartChoice = Static<typeof StartChoiceSchema>;

export function useStartChoice(): [StartChoice | undefined, (next: StartChoice) => void] {
  const store = useHost().store;
  const [text, save] = useMMKVString(START_KEY, store.data);
  const value: unknown = text === undefined ? undefined : JSON.parse(text);

  return [
    Value.Check(StartChoiceSchema, value) ? value : undefined,
    (next) => save(JSON.stringify(next)),
  ];
}

export function clearStartChoice(records: KeyValue): void {
  records.remove(START_KEY);
}

export type PhotosUpdate = (current: readonly StagedPhoto[]) => readonly StagedPhoto[];

export type FilesUpdate = (current: readonly StagedFile[]) => readonly StagedFile[];

export function useStagedPhotos(chat?: IdChat) {
  const { items, update } = useStagedList("photos", chat, parseStagedPhotos);

  return { photos: items, update };
}

export function useStagedFiles(chat?: IdChat) {
  const { items, update } = useStagedList("files", chat, parseStagedFiles);

  return { files: items, update };
}

function useStagedList<T>(
  kind: "photos" | "files",
  chat: IdChat | undefined,
  parse: (text: string | undefined) => readonly T[],
) {
  const store = useHost().store;
  const [text, save] = useMMKVString(JSON.stringify([kind, chat ?? "new"]), store.data);

  const update = (next: (current: readonly T[]) => readonly T[]) => {
    save((previous) => {
      const items = next(parse(previous));

      return items.length === 0 ? undefined : JSON.stringify(items);
    });
  };

  return { items: parse(text), update };
}
