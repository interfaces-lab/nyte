import { Type } from "typebox";
import type { Static } from "typebox";
import { Value } from "typebox/value";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { ChatsWithdrawn, IdChat, StoreFile, StoreThinking } from "@nyte-ai/sdk/server";
import { draftWithReturned, takenBack } from "@nyte-ai/sdk/view";
import { parseStagedFiles } from "../media/staged-files.ts";
import { parseJson } from "../store/saved.ts";
import type { KeyValue } from "../store/saved.ts";

export const START_KEY = JSON.stringify(["start", "new"]);

export const ThinkingSchema = Type.Unsafe<StoreThinking>(Type.String());

const StartChoiceSchema = Type.Object({
  model: Type.Optional(Type.Object({ provider: Type.String(), id: Type.String() })),
  thinking: Type.Optional(ThinkingSchema),
});

export type StartChoice = Static<typeof StartChoiceSchema>;

export function parseStartChoice(text: string | undefined): StartChoice | undefined {
  const value = text === undefined ? undefined : parseJson(text);

  return Value.Check(StartChoiceSchema, value) ? value : undefined;
}

export function draftKey(chat: IdChat | undefined): string {
  return JSON.stringify(["draft", chat ?? "new"]);
}

export function stagedKey(kind: "photos" | "files", chat: IdChat | undefined): string {
  return JSON.stringify([kind, chat ?? "new"]);
}

export function returnToDraft(
  records: KeyValue,
  chat: IdChat | undefined,
  back: { readonly text: string; readonly files?: readonly StoreFile[] },
): void {
  const key = draftKey(chat);
  const draft = draftWithReturned(records.getString(key) ?? "", back.text);

  if (draft !== "") records.set(key, draft);

  if (back.files === undefined || back.files.length === 0) return;
  const files = stagedKey("files", chat);
  const returned = back.files.map((file) => ({ id: crypto.randomUUID(), ...file }));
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
