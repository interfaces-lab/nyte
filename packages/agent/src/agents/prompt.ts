import type { ChatsEntry } from "@nyte-ai/sdk/server";
import { readMessage } from "../history.ts";
import type { InputPart } from "../history.ts";
import type { Turn } from "../turn.ts";

/** What an external agent is sent for some of the chat's messages: their text and their images. */
export interface AgentPrompt {
  readonly text: string;
  readonly images: readonly Extract<InputPart, { readonly type: "image" }>[];
}

/**
 * Reads chat entries into one prompt for an external agent, as {@link readMessage} reads each
 * message. The text is joined with blank lines, and the images are sent beside it.
 */
export async function buildAgentPrompt(
  entries: readonly ChatsEntry[],
  turn: Pick<Turn, "attachment">,
  options: { readonly images: boolean },
): Promise<AgentPrompt> {
  const parts = await Promise.all(
    entries.map(({ message }) => readMessage(message, turn, options)),
  );
  const read = parts.flat();

  return {
    text: read
      .flatMap((part) =>
        part.type === "text" && part.text.trim() !== "" ? [part.text.trim()] : [],
      )
      .join("\n\n"),
    images: read.filter((part) => part.type === "image"),
  };
}
