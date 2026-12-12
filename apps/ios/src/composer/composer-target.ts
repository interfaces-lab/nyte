import type { IdChat, StoreItem, StoreModel, StoreThinking } from "@nyte-ai/sdk/server";
import type { Projects } from "./projects.ts";

/** New Agent: a chat that starts in the chosen folder, with the chosen model and thinking. */
export interface NewTarget {
  readonly kind: "new";
  /** How the started chat opens: in New Agent's place when it is a page, over the tabs from the dock. */
  readonly opens: "replace" | "push";
  readonly projects: Projects;
  readonly model: StoreModel | undefined;
  readonly thinking: StoreThinking | undefined;
}

/** An open chat, which the chat screen drives. */
export interface ChatTarget {
  readonly kind: "chat";
  readonly chat: IdChat;
  /** The chat's folder, where `@` finds files. */
  readonly folder: string | undefined;
  readonly running: boolean;
  readonly stopping: boolean;
  /** The chat's inbox as `turns.watch` last said, or undefined before it has. */
  readonly inbox: readonly StoreItem[] | undefined;
  /** Called once a message is in the outbox, so the transcript can show it. */
  readonly onSent: () => void;
  readonly onStop: () => void;
}

export type ComposerTarget = NewTarget | ChatTarget;

/** The chat whose draft the composer holds, or undefined for New Agent's. */
export function targetChat(target: ComposerTarget): IdChat | undefined {
  return target.kind === "chat" ? target.chat : undefined;
}
