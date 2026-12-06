import type {
  Method,
  StoreModel,
  StoreThinking,
  IdChat,
  IdEntry,
  IdRun,
} from "@nyte-ai/sdk/server";

export type ComposerOp =
  | { readonly kind: "set"; readonly text: string; readonly cursor: number }
  | { readonly kind: "focus" };

/** What `reduce` asks the runner to do. Each has one handler in `effects/handlers.ts`. */
export type Effect =
  | { readonly kind: "follow"; readonly chat: IdChat }
  | { readonly kind: "new-chat" }
  | {
      readonly kind: "send";
      readonly seq: number;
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
      readonly seq: number;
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
    }
  | { readonly kind: "push"; readonly folder: string }
  | {
      readonly kind: "login";
      readonly provider: string;
      readonly method: string;
      readonly browser: "host" | "elsewhere";
    }
  | { readonly kind: "list-files"; readonly folder: string }
  | { readonly kind: "watch-git"; readonly folder: string }
  | { readonly kind: "watch-remote"; readonly open: boolean }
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
  | {
      readonly kind: "restore";
      readonly run: IdRun;
      readonly folder: string;
      readonly to: string;
      readonly from: string | null;
      readonly undo: boolean;
    }
  | { readonly kind: "composer"; readonly op: ComposerOp }
  | { readonly kind: "scroll"; readonly to: "page-up" | "page-down" | "latest" }
  | { readonly kind: "copy"; readonly text: string }
  | { readonly kind: "open-url"; readonly url: string }
  | { readonly kind: "editor"; readonly text: string }
  | { readonly kind: "notify"; readonly title: string; readonly body: string }
  | { readonly kind: "exit"; readonly code: number };
