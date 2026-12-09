import type {
  ChatsMark,
  IdChat,
  IdEntry,
  IdRun,
  Method,
  StoreModel,
  StoreThinking,
} from "@nyte-ai/sdk/server";
import type { EntryPurpose } from "./msg.ts";

export type ComposerOp =
  | { readonly kind: "set"; readonly text: string; readonly cursor: number }
  | { readonly kind: "focus" };

/** What `reduce` asks the runner to do. Each has one handler in `effects/runner.ts`. */
export type Effect =
  | { readonly kind: "follow"; readonly chat: IdChat }
  | { readonly kind: "load-chats"; readonly before: ChatsMark }
  | {
      readonly kind: "load-turns";
      readonly chat: IdChat;
      readonly before: IdEntry;
      readonly generation: number;
    }
  | {
      readonly kind: "load-work";
      readonly chat: IdChat;
      readonly turn: IdEntry;
      readonly generation: number;
    }
  | {
      /** Follows the work of `turn`, the latest one, or stops following when it is null. */
      readonly kind: "watch-work";
      readonly chat: IdChat;
      readonly turn: IdEntry | null;
      readonly generation: number;
    }
  | {
      readonly kind: "read-entry";
      readonly chat: IdChat;
      readonly entry: IdEntry;
      readonly purpose: EntryPurpose;
    }
  | { readonly kind: "read-tree"; readonly chat: IdChat }
  | { readonly kind: "read-calls"; readonly chat: IdChat; readonly entries: readonly IdEntry[] }
  | { readonly kind: "read-whole"; readonly chat: IdChat; readonly entries: readonly IdEntry[] }
  | { readonly kind: "list-models" }
  | { readonly kind: "new-chat"; readonly draft: string }
  | {
      /** Starts a chat as a copy of this one's path up to `entry`, or its head when null, and opens it with `draft`. */
      readonly kind: "fork";
      readonly chat: IdChat;
      readonly entry: IdEntry | null;
      readonly draft: string;
    }
  | {
      readonly kind: "send";
      readonly chat: IdChat;
      /** Set for a chat the server doesn't have yet, which is created first. */
      readonly create: {
        readonly folder: string;
        readonly model: StoreModel | null;
        readonly thinking: StoreThinking | null;
      } | null;
      readonly text: string;
      readonly delivery: "steer" | "queue";
    }
  | {
      readonly kind: "edit";
      readonly chat: IdChat;
      readonly entry: IdEntry;
      readonly text: string;
    }
  | {
      readonly kind: "call";
      readonly method: Method;
      /** The method's own params: build this effect with `call` in `reduce.ts`, which checks them. */
      readonly params: object;
      /** Shown once the call has answered. */
      readonly done: string | null;
      /** Run once the call has answered, for what the call changed that no watch reports. */
      readonly next: Effect | null;
    }
  | { readonly kind: "discard"; readonly ids: readonly IdEntry[] }
  | { readonly kind: "push"; readonly folder: string }
  | { readonly kind: "compact"; readonly chat: IdChat }
  | {
      readonly kind: "login";
      readonly provider: string;
      readonly method: string;
      readonly browser: "host" | "elsewhere";
    }
  | { readonly kind: "list-files"; readonly folder: string }
  | { readonly kind: "read-skills"; readonly folder: string }
  | { readonly kind: "watch-git"; readonly folder: string }
  | { readonly kind: "watch-remote"; readonly open: boolean }
  | { readonly kind: "pair"; readonly open: boolean }
  | {
      readonly kind: "load-changes";
      readonly run: IdRun;
      readonly folder: string;
      readonly old: string;
      readonly new: string;
    }
  | {
      readonly kind: "load-patch";
      readonly folder: string;
      readonly old: string;
      readonly new: string;
      readonly path: string;
    }
  | { readonly kind: "load-refs"; readonly folder: string }
  | { readonly kind: "search"; readonly folder: string; readonly query: string }
  | { readonly kind: "composer"; readonly op: ComposerOp }
  | { readonly kind: "scroll"; readonly to: "page-up" | "page-down" | "latest" }
  | { readonly kind: "copy"; readonly text: string }
  | { readonly kind: "open-url"; readonly url: string }
  | { readonly kind: "editor"; readonly text: string }
  | { readonly kind: "notify"; readonly title: string; readonly body: string }
  | { readonly kind: "exit"; readonly code: number };
