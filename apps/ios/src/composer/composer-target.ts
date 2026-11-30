import type {
  Configuration,
  Delivery,
  HeadName,
  SessionCatalogView,
  SessionId,
  WorkspaceId,
} from "@nyte-ai/sdk";
import type { DraftContent } from "../media/attachments.ts";
import type { SendOutcome } from "../chat/remote-chat.ts";

interface NewTarget {
  kind: "new";
}

export interface SessionTarget {
  kind: "session";
  sessionId: SessionId;
  head: string;
  heads: readonly HeadName[];
  config: Configuration | null;
  workspace: WorkspaceId | undefined;
  catalog: SessionCatalogView;
  sending: boolean;
  running: boolean;
  stopping: boolean;
  error: string | undefined;
  onSend: (content: DraftContent, delivery?: Delivery) => Promise<SendOutcome>;
  onStop: () => void;
  onChooseHead: (head: HeadName) => void;
}

export type ComposerTarget = NewTarget | SessionTarget;
