import type { IdChat, StoreItem, StoreModel, StoreThinking } from "@nyte-ai/sdk/server";
import type { StopControl } from "@nyte-ai/sdk/view";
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
  /** What Stop does while the chat's run goes: stop it, wait while it stops, or force it. */
  readonly stop: StopControl;
  /** The chat's inbox as `turns.watch` last said, or undefined before it has. */
  readonly inbox: readonly StoreItem[] | undefined;
  /** Called once a message is in the outbox, so the transcript can show it. */
  readonly onSent: () => void;
  readonly onStop: () => void;
  /** The question the composer answers in place of a message, while one takes the owner's words. */
  readonly answering: Answering | undefined;
}

/** A question the composer answers: its text is the owner's own answer, and Send answers. */
export interface Answering {
  readonly text: string;
  /** Whether the answer is to the question's last step, so Send submits instead of going on. */
  readonly last: boolean;
  /** The answers are on their way or in, or the server can't take them now. */
  readonly blocked: boolean;
  /** Why Send can't answer yet, while a question has neither a choice nor a typed answer. */
  readonly waits: string | undefined;
  readonly change: (text: string) => void;
  readonly submit: () => void;
}

export type ComposerTarget = NewTarget | ChatTarget;

/** The chat whose draft the composer holds, or undefined for New Agent's. */
export function targetChat(target: ComposerTarget): IdChat | undefined {
  return target.kind === "chat" ? target.chat : undefined;
}
