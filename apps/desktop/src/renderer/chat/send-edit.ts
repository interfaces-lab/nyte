import type { Connection } from "@nyte-ai/sdk/connect";
import type { IdChat, ModelsView } from "@nyte-ai/sdk/server";
import { recordUse } from "../composer/last-used.ts";
import type { MessageEditing } from "./user-message.tsx";

export function messageEditor(
  connection: Connection,
  chat: IdChat,
  remembersIn: ModelsView | undefined,
): MessageEditing["onEdit"] {
  return async (entry, content, { model, thinkingLevel }) => {
    const chosen =
      model === undefined
        ? undefined
        : { model, ...(thinkingLevel === undefined ? {} : { thinking: thinkingLevel }) };

    await connection.call("chats.edit", {
      chat,
      id: `entry_${crypto.randomUUID()}`,
      entry,
      text: content.text,
      files: [
        ...content.files.map((file) => ({ path: file.path })),
        ...content.attachments.map((attachment) => ({ path: attachment.upload.path })),
      ],
      ...chosen,
    });
    if (chosen !== undefined && remembersIn !== undefined) {
      recordUse(connection, remembersIn, chosen);
    }
  };
}
