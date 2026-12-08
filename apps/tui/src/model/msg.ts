import type {
  ActivityRecord,
  ChatsChange,
  ChatsEntry,
  ChatsListChange,
  ChatsListPage,
  ChatsTree,
  ChatsTurns,
  ChatsWorkChange,
  IdChat,
  IdEntry,
  IdRun,
  ModelsGlance,
  ResourcesSkill,
  ModelsStep,
  ModelsView,
  Result,
  TailscalePairing,
  TailscaleStatus,
  WorkspaceChange,
  WorkspaceChanged,
} from "@nyte-ai/sdk/server";
import type { ConnectionState, Unsent } from "@nyte-ai/sdk/connect";
import type { SearchMatch, Tone } from "./state.ts";

/** What a whole entry was read for, once `turns.watch` sent only the start of its text. */
export type EntryPurpose = "edit" | "copy";

export type DialogName =
  | "commands"
  | "chats"
  | "tree"
  | "messages"
  | "inbox"
  | "remote"
  | "models"
  | "thinking"
  | "accounts"
  | "git"
  | "changes"
  | "help";

/** What the server and the terminal reported. */
export type Fact =
  | { readonly kind: "connection"; readonly state: ConnectionState }
  | { readonly kind: "focus"; readonly focused: boolean }
  | { readonly kind: "chats-event"; readonly event: ChatsListChange }
  | { readonly kind: "chats-listed"; readonly page: ChatsListPage }
  | { readonly kind: "chat-event"; readonly chat: IdChat; readonly event: ChatsChange }
  | {
      readonly kind: "turns-loaded";
      readonly chat: IdChat;
      readonly generation: number;
      readonly before: IdEntry;
      readonly page: ChatsTurns;
    }
  | {
      readonly kind: "work-event";
      readonly chat: IdChat;
      readonly generation: number;
      readonly turn: IdEntry;
      readonly event: ChatsWorkChange;
    }
  | {
      readonly kind: "entry-read";
      readonly chat: IdChat;
      readonly entry: ChatsEntry;
      readonly purpose: EntryPurpose;
    }
  | { readonly kind: "tree-read"; readonly chat: IdChat; readonly tree: ChatsTree }
  | { readonly kind: "chat-missing"; readonly chat: IdChat; readonly message: string }
  | { readonly kind: "files"; readonly folder: string; readonly paths: readonly string[] }
  | { readonly kind: "skills"; readonly folder: string; readonly list: readonly ResourcesSkill[] }
  | { readonly kind: "git-event"; readonly folder: string; readonly event: WorkspaceChange }
  | { readonly kind: "remote"; readonly status: TailscaleStatus }
  | {
      readonly kind: "whole-read";
      readonly chat: IdChat;
      readonly texts: readonly { readonly entry: IdEntry; readonly text: string }[];
    }
  | {
      readonly kind: "calls-read";
      readonly chat: IdChat;
      readonly calls: readonly {
        readonly id: string;
        readonly input: Readonly<Record<string, unknown>>;
      }[];
    }
  | { readonly kind: "pair-opened"; readonly qr: readonly string[] }
  | { readonly kind: "pairing"; readonly pairing: TailscalePairing }
  | { readonly kind: "pair-failed"; readonly text: string }
  | { readonly kind: "models"; readonly glance: ModelsGlance }
  | { readonly kind: "activity"; readonly records: readonly ActivityRecord[] }
  | { readonly kind: "models-listed"; readonly catalog: ModelsView }
  | { readonly kind: "login-started"; readonly id: string; readonly provider: string }
  | { readonly kind: "login-step"; readonly id: string; readonly step: ModelsStep }
  | { readonly kind: "blank"; readonly chat: IdChat }
  | { readonly kind: "outbox"; readonly unsent: readonly Unsent[] }
  | { readonly kind: "notice"; readonly tone: Tone; readonly text: string }
  | {
      readonly kind: "changes-loaded";
      readonly run: IdRun;
      readonly files: readonly WorkspaceChanged[];
    }
  | {
      readonly kind: "text-loaded";
      readonly title: string;
      readonly text: string;
      readonly diff: boolean;
    }
  | { readonly kind: "refs-loaded"; readonly folder: string; readonly refs: Result<"git.refs"> }
  | {
      readonly kind: "search-matches";
      readonly query: string;
      readonly matches: readonly SearchMatch[];
    }
  | { readonly kind: "search-done"; readonly query: string }
  | {
      readonly kind: "restored";
      readonly run: IdRun;
      readonly result: Result<"git.restore">;
      readonly undo: boolean;
    }
  | { readonly kind: "edited"; readonly text: string };

/** What the user asked for. */
export type Intent =
  | { readonly kind: "draft"; readonly text: string; readonly cursor: number }
  | { readonly kind: "submit"; readonly delivery: "steer" | "queue" }
  | { readonly kind: "interrupt" }
  | { readonly kind: "cancel" }
  | { readonly kind: "open"; readonly dialog: DialogName }
  | { readonly kind: "move"; readonly by: number }
  | { readonly kind: "accept" }
  | { readonly kind: "close" }
  | { readonly kind: "typed"; readonly text: string }
  | { readonly kind: "key"; readonly key: string }
  | { readonly kind: "toggle-tools" }
  | { readonly kind: "read-earlier" }
  | { readonly kind: "edit-last" }
  | { readonly kind: "editor" }
  | { readonly kind: "scroll"; readonly to: "page-up" | "page-down" | "latest" }
  | { readonly kind: "seen" };

export type Msg = Fact | Intent;
