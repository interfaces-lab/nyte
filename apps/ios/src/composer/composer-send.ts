import type { Connection } from "@nyte-ai/sdk/connect";
import type { IdChat, Result, StoreDefault } from "@nyte-ai/sdk/server";
import type { StagedMessage } from "../media/staged-message.ts";
import type { KeyValue } from "../store/saved.ts";
import { draftKey, parseStartChoice, returnToDraft, START_KEY } from "./draft-records.ts";

/** Keeps the chat ID of attachments already uploaded for a refused opening message. */
export function sendNewChat(
  connection: Pick<Connection, "call"> & { readonly outbox: Pick<Connection["outbox"], "send"> },
  records: KeyValue,
  folder: string,
  defaults: StoreDefault | undefined,
  message: Pick<StagedMessage, "text" | "files" | "uploadChat">,
): IdChat {
  const chat: IdChat = message.uploadChat ?? `chat_${crypto.randomUUID()}`;
  const chosen = parseStartChoice(records.getString(START_KEY));

  connection.outbox.send({
    chat,
    text: message.text,
    ...(message.files.length === 0 ? {} : { files: message.files }),
    create: { folder, ...(chosen ?? defaults) },
  });

  if (chosen !== undefined) {
    void connection.call("models.set_default", chosen).catch(() => undefined);
  }
  records.remove(draftKey(undefined));
  records.remove(START_KEY);

  return chat;
}

/** Returns the typed command to the draft if the server refuses it. */
export async function sendCommand(
  connection: Pick<Connection, "call">,
  records: KeyValue,
  chat: IdChat,
  typed: string,
  command: { readonly name: string; readonly argument: string },
): Promise<Result<"commands.run">> {
  records.remove(draftKey(chat));

  try {
    return await connection.call("commands.run", {
      chat,
      id: `entry_${crypto.randomUUID()}`,
      name: command.name,
      ...(command.argument === "" ? {} : { text: command.argument }),
    });
  } catch (cause: unknown) {
    returnToDraft(records, chat, { text: typed });
    throw cause;
  }
}
