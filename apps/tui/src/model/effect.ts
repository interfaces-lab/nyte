import type {
  IdChat,
  IdEntry,
  IdRun,
  Method,
  Params,
  StoreModel,
  StoreThinking,
} from "@nyte-ai/sdk/server";
import type { References } from "../lib/mentions.ts";
import type { EntryPurpose } from "./msg.ts";

export type ComposerOp =
  | { readonly kind: "set"; readonly text: string; readonly cursor: number }
  | { readonly kind: "splice"; readonly from: number; readonly to: number; readonly text: string }
  | { readonly kind: "focus" };

export interface SentDraft {
  readonly text: string;
  readonly references: References;
}

interface CallWith<M extends Method, Meta = null> {
  readonly kind: "call";
  readonly method: M;
  readonly params: Params<M>;
  readonly reply: Meta;
}

export type RepliedCall =
  | CallWith<"turns.list", { readonly generation: number }>
  | CallWith<"entries.read", { readonly purpose: EntryPurpose }>
  | CallWith<"entries.list">
  | CallWith<"catalog.watch">
  | CallWith<"files.watch">
  | CallWith<"git.changes", { readonly run: IdRun }>
  | CallWith<"git.refs">
  | CallWith<"models.refresh">
  | CallWith<"runs.stop">;

export type CallEffect =
  | {
      readonly kind: "call";
      readonly method: Method;
      readonly params: object;
      readonly done: string | null;
      readonly reply?: undefined;
    }
  | ({ readonly done?: undefined } & RepliedCall);

export type Effect =
  | { readonly kind: "follow"; readonly chat: IdChat }
  | { readonly kind: "watch-chats"; readonly limit: number }
  | { readonly kind: "read-whole"; readonly chat: IdChat; readonly entries: readonly IdEntry[] }
  | { readonly kind: "new-chat"; readonly draft: SentDraft | null }
  | {
      readonly kind: "fork";
      readonly chat: IdChat;
      readonly entry: IdEntry | null;
      readonly draft: SentDraft | null;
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
  | CallEffect
  | { readonly kind: "discard"; readonly ids: readonly IdEntry[] }
  | { readonly kind: "push"; readonly folder: string }
  | { readonly kind: "compact"; readonly chat: IdChat }
  | {
      readonly kind: "login";
      readonly provider: string;
      readonly method: string;
      readonly browser: "host" | "elsewhere";
    }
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
      readonly kind: "load-patch";
      readonly folder: string;
      readonly old: string;
      readonly new: string;
      readonly path: string;
    }
  | { readonly kind: "search"; readonly folder: string; readonly query: string }
  | { readonly kind: "composer"; readonly op: ComposerOp }
  | { readonly kind: "scroll"; readonly to: "page-up" | "page-down" | "latest" }
  | { readonly kind: "copy"; readonly text: string }
  | { readonly kind: "open-url"; readonly url: string }
  | { readonly kind: "editor"; readonly text: string }
  | { readonly kind: "notify"; readonly title: string; readonly body: string }
  | { readonly kind: "exit"; readonly code: number };
