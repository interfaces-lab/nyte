import { createMentionRanking, MENTION_FILE_ID } from "@nyte-ai/sdk/view";
import type { MentionRecency, RankedMention } from "@nyte-ai/sdk/view";
import { mentionFile } from "../feeds/use-folder-files.ts";
import type { MentionFile } from "../feeds/use-folder-files.ts";

const CONVERSATION_SUGGESTION = {
  kind: "mention",
  id: "current-conversation",
  label: "Current conversation",
  description: "Use this conversation as context",
  icon: "more",
} as const;

export type MentionSuggestion = typeof CONVERSATION_SUGGESTION;

export interface FileSuggestion {
  readonly kind: "file";
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly icon: "file" | "folder";
  readonly file: MentionFile;
  readonly recent?: true;
}

export type MentionRanking = (
  rawQuery: string,
  hasConversationContext: boolean,
  recency: MentionRecency,
) => readonly (FileSuggestion | MentionSuggestion)[];

function fileSuggestion(ranked: RankedMention<MentionFile>): FileSuggestion {
  const file = ranked.file;

  const shown = file.displayPath.replace(/\/$/u, "");

  const suggestion: FileSuggestion = {
    kind: "file",
    id: `${MENTION_FILE_ID}${file.path}`,
    label: file.label.replace(/\/$/u, ""),
    description:
      file.kind === "folder" ? shown : shown.slice(0, Math.max(0, shown.lastIndexOf("/"))),
    icon: file.kind,
    file,
  };

  return ranked.recent ? { ...suggestion, recent: true } : suggestion;
}

export function knownMentionFiles(root: string, recency: MentionRecency): readonly MentionFile[] {
  const prefix = `${root.replace(/\/$/u, "")}/`;

  const paths = new Set([
    ...recency.accepted.flatMap((id) =>
      id.startsWith(MENTION_FILE_ID) ? [id.slice(MENTION_FILE_ID.length)] : [],
    ),
    ...recency.opened,
  ]);

  return [...paths].flatMap((path) =>
    path.startsWith(prefix) && path.length > prefix.length
      ? [
          mentionFile(root, {
            path: path.slice(prefix.length).replace(/\/$/u, ""),
            kind: path.endsWith("/") ? "directory" : "file",
          }),
        ]
      : [],
  );
}

export function createMentionSuggestionRanking(files: readonly MentionFile[]): MentionRanking {
  const rank = createMentionRanking(files);

  return (rawQuery, hasConversationContext, recency) => {
    const query = rawQuery.trim().toLocaleLowerCase();

    const conversation =
      hasConversationContext &&
      (CONVERSATION_SUGGESTION.label.toLocaleLowerCase().includes(query) ||
        CONVERSATION_SUGGESTION.description.toLocaleLowerCase().includes(query))
        ? [CONVERSATION_SUGGESTION]
        : [];

    return [...conversation, ...rank(rawQuery, recency).map(fileSuggestion)];
  };
}
