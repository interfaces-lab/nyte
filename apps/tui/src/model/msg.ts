import type {
  ModelsStep,
  ModelsView,
  ChatsChange,
  ChatsListChange,
  IdChat,
  IdRun,
  Result,
  TailscaleStatus,
  WorkspaceChange,
  WorkspaceChanged,
} from "@nyte-ai/sdk/server";
import type { LinkState } from "../server/link.ts";
import type { SearchMatch, Tone } from "./state.ts";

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
  | { readonly kind: "link"; readonly state: LinkState }
  | { readonly kind: "focus"; readonly focused: boolean }
  | { readonly kind: "chats-event"; readonly event: ChatsListChange }
  | { readonly kind: "chat-event"; readonly chat: IdChat; readonly event: ChatsChange }
  | { readonly kind: "chat-missing"; readonly chat: IdChat; readonly message: string }
  | { readonly kind: "files"; readonly folder: string; readonly paths: readonly string[] }
  | { readonly kind: "git-event"; readonly folder: string; readonly event: WorkspaceChange }
  | { readonly kind: "remote"; readonly status: TailscaleStatus }
  | { readonly kind: "models"; readonly view: ModelsView }
  | { readonly kind: "login-started"; readonly id: string; readonly provider: string }
  | { readonly kind: "login-step"; readonly id: string; readonly step: ModelsStep }
  | { readonly kind: "blank"; readonly chat: IdChat }
  | {
      readonly kind: "settled";
      readonly seq: number;
      readonly chat: IdChat;
      readonly text: string;
      readonly failure: string | null;
    }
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
  | { readonly kind: "edit-last" }
  | { readonly kind: "editor" }
  | { readonly kind: "scroll"; readonly to: "page-up" | "page-down" | "latest" }
  | { readonly kind: "seen" };

export type Msg = Fact | Intent;
