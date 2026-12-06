import type {
  Delivery,
  HeadName,
  ModelRef,
  SessionCatalogView,
  SessionId,
  Thinking,
  WorkspaceId,
} from "@nyte-ai/sdk";
import type { DraftContent } from "../media/attachments.ts";
import type { SendOutcome } from "../chat/use-send.ts";
import type { Projects } from "./projects.ts";

/** New Agent: a chat that starts in the chosen project, with the chosen model and thinking. */
export interface NewTarget {
  kind: "new";
  /** How the started chat opens: in New Agent's place when it is a page, over it when it is the Home tab. */
  opens: "replace" | "push";
  projects: Projects;
  model: ModelRef | undefined;
  thinking: Thinking | undefined;
}

/** An open chat, which the chat screen drives. */
export interface SessionTarget {
  kind: "session";
  sessionId: SessionId;
  head: string;
  heads: readonly HeadName[];
  workspace: WorkspaceId | undefined;
  catalog: SessionCatalogView;
  running: boolean;
  stopping: boolean;
  error: string | undefined;
  onSend: (content: DraftContent, delivery?: Delivery) => Promise<SendOutcome>;
  onStop: () => void;
  onChooseHead: (head: HeadName) => void;
}

export type ComposerTarget = NewTarget | SessionTarget;
