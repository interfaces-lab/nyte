import type { Connection } from "@nyte-ai/sdk/connect";
import type { IdChat, ModelsView } from "@nyte-ai/sdk/server";
import type { ComposerContent } from "@nyte-ai/sdk/view";
import { recordUse } from "../composer/last-used.ts";
import type { MessageEditing } from "./user-message.tsx";

export function contentPaths(content: ComposerContent): readonly string[] {
  return [
    ...content.files.map((file) => file.path),
    ...content.attachments.map((attachment) => attachment.upload.path),
  ];
}

export function messageEditor(
  connection: Connection,
  chat: IdChat,
  remembersIn: ModelsView | undefined,
): MessageEditing["onEdit"] {
  return async (entry, id, content, { model, thinkingLevel }) => {
    const chosen =
      model === undefined || !connection.supports("chats.edit", "model")
        ? undefined
        : { model, ...(thinkingLevel === undefined ? {} : { thinking: thinkingLevel }) };

    await connection.call("chats.edit", {
      chat,
      id,
      entry,
      text: content.text,
      files: contentPaths(content).map((path) => ({ path })),
      ...chosen,
    });
    if (chosen !== undefined && remembersIn !== undefined) {
      recordUse(connection, remembersIn, chosen);
    }
  };
}
