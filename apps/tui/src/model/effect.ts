import type {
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

export type Effect =
  | { readonly kind: "follow"; readonly chat: IdChat }
  | { readonly kind: "watch-chats"; readonly limit: number }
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
  | { readonly kind: "read-whole"; readonly chat: IdChat; readonly entries: readonly IdEntry[] }
  | { readonly kind: "new-chat"; readonly draft: string }
  | {
      readonly kind: "fork";
      readonly chat: IdChat;
      readonly entry: IdEntry | null;
      readonly draft: string;
    }
  | {
      readonly kind: "send";
      readonly chat: IdChat;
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
      readonly params: object;
      readonly done: string | null;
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
  | { readonly kind: "join"; readonly link: string }
  | { readonly kind: "join-cancel" }
  | {
      readonly kind: "resolve-folder";
      readonly cwd: string;
      readonly serverHome: string | undefined;
    }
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
