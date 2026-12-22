import type { IdChat, StoreItem, StoreModel, StoreThinking } from "@nyte-ai/sdk/server";
import type { StopControl } from "@nyte-ai/sdk/view";
import type { Projects } from "./projects.ts";

export interface NewTarget {
  readonly kind: "new";
  readonly projects: Projects;
  readonly model: StoreModel | undefined;
  readonly thinking: StoreThinking | undefined;
}

export interface ChatTarget {
  readonly kind: "chat";
  readonly chat: IdChat;
  readonly folder: string | undefined;
  readonly running: boolean;
  readonly stop: StopControl;
  readonly inbox: readonly StoreItem[] | undefined;
  readonly onSent: () => void;
  readonly onStop: () => void;
  readonly answering: Answering | undefined;
}

export interface Answering {
  readonly text: string;
  readonly last: boolean;
  readonly blocked: boolean;
  readonly waits: string | undefined;
  readonly change: (text: string) => void;
  readonly submit: () => void;
}

export type ComposerTarget = NewTarget | ChatTarget;

export function targetChat(target: ComposerTarget): IdChat | undefined {
  return target.kind === "chat" ? target.chat : undefined;
}
