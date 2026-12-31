import type { IdChat, StoreDefault, StoreItem } from "@nyte-ai/sdk/server";
import type { StopControl } from "@nyte-ai/sdk/view";
import type { Projects } from "./projects.ts";

export interface NewTarget {
  readonly kind: "new";
  readonly projects: Projects;
  readonly defaults: StoreDefault | undefined;
}

export interface ChatTarget {
  readonly kind: "chat";
  readonly chat: IdChat;
  readonly title: string;
  readonly folder: string | undefined;
  readonly running: boolean;
  readonly stop: StopControl;
  readonly inbox: readonly StoreItem[] | undefined;
  readonly onSent: () => void;
  readonly onStop: () => void;
}

export type ComposerTarget = NewTarget | ChatTarget;

export function targetChat(target: ComposerTarget): IdChat | undefined {
  return target.kind === "chat" ? target.chat : undefined;
}
