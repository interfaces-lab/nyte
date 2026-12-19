import type {
  ActivityRecord,
  ChatsChange,
  ChatsListChange,
  ChatsWorkChange,
  IdChat,
  IdEntry,
  Method,
  ModelsStep,
  ModelsView,
  Result,
  SettingsSetting,
  Stream,
  Events,
  TailscalePairing,
  TailscaleStatus,
  WorkspaceChange,
} from "@nyte-ai/sdk/server";
import type { ConnectionState, Unsent } from "@nyte-ai/sdk/connect";
import type { RepliedCall } from "./effect.ts";
import type { Paste } from "./pastes.ts";
import type { SearchMatch, Tone } from "./state.ts";

export type EntryPurpose = "edit" | "copy" | "fork";

export type DialogName =
  | "commands"
  | "chats"
  | "tree"
  | "messages"
  | "fork"
  | "inbox"
  | "remote"
  | "models"
  | "thinking"
  | "settings"
  | "accounts"
  | "git"
  | "changes"
  | "help";

type ReplyFactOf<C extends RepliedCall> = C extends {
  readonly method: infer M extends Method;
  readonly params: infer P;
  readonly reply: infer R;
}
  ? {
      readonly kind: "replied";
      readonly method: M;
      readonly params: P;
      readonly reply: R;
      readonly result: M extends Stream ? Events<M> : Result<M>;
    }
  : never;

/** The result of a {@link RepliedCall}, with the method, params and `reply` it was made with. */
export type ReplyFact = ReplyFactOf<Exclude<RepliedCall, { readonly method: "work.list" }>>;

/** Something that happened outside the person's hands: a server event, a call's result, the connection or the terminal. */
export type Fact =
  | { readonly kind: "connection"; readonly state: ConnectionState }
  | { readonly kind: "focus"; readonly focused: boolean }
  | { readonly kind: "chats-event"; readonly event: ChatsListChange }
  | { readonly kind: "chat-event"; readonly chat: IdChat; readonly event: ChatsChange }
  | {
      readonly kind: "work-event";
      readonly chat: IdChat;
      readonly generation: number;
      readonly turn: IdEntry;
      readonly event: ChatsWorkChange;
    }
  | ReplyFact
  | { readonly kind: "chat-missing"; readonly chat: IdChat; readonly message: string }
  | { readonly kind: "git-event"; readonly folder: string; readonly event: WorkspaceChange }
  | { readonly kind: "remote"; readonly status: TailscaleStatus }
  | {
      readonly kind: "whole-read";
      readonly chat: IdChat;
      readonly texts: readonly { readonly entry: IdEntry; readonly text: string }[];
    }
  | { readonly kind: "pair-opened"; readonly qr: readonly string[]; readonly link: string }
  | { readonly kind: "join-host"; readonly name: string }
  | { readonly kind: "join-code"; readonly code: string }
  | { readonly kind: "join-failed"; readonly text: string }
  | { readonly kind: "folder-resolved"; readonly folder: string }
  | { readonly kind: "chat-created"; readonly chat: IdChat }
  | {
      readonly kind: "send-refused";
      readonly chat: IdChat;
      readonly text: string;
      readonly reason: string;
    }
  | { readonly kind: "pairing"; readonly pairing: TailscalePairing }
  | { readonly kind: "pair-failed"; readonly text: string }
  | { readonly kind: "models"; readonly view: ModelsView }
  | { readonly kind: "settings"; readonly settings: readonly SettingsSetting[] }
  | { readonly kind: "activity"; readonly records: readonly ActivityRecord[] }
  | { readonly kind: "login-started"; readonly id: string; readonly provider: string }
  | { readonly kind: "login-step"; readonly id: string; readonly step: ModelsStep }
  | { readonly kind: "blank"; readonly chat: IdChat }
  | { readonly kind: "forked"; readonly chat: IdChat }
  | { readonly kind: "outbox"; readonly unsent: readonly Unsent[] }
  | { readonly kind: "notice"; readonly tone: Tone; readonly text: string }
  | {
      readonly kind: "text-loaded";
      readonly title: string;
      readonly text: string;
      readonly diff: boolean;
    }
  | {
      readonly kind: "search-matches";
      readonly query: string;
      readonly matches: readonly SearchMatch[];
    }
  | { readonly kind: "search-done"; readonly query: string }
  | { readonly kind: "edited"; readonly text: string };

/** Something the person did: a key, a paste, an edit to the draft or a choice in a dialog. */
export type Intent =
  | { readonly kind: "draft"; readonly text: string; readonly cursor: number }
  | ({ readonly kind: "paste" } & Paste)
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
