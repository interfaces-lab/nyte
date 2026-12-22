import type {
  IdChat,
  IdEntry,
  IdRun,
  Method,
  Params,
  StoreModel,
  StoreThinking,
} from "@nyte-ai/sdk/server";
import type { EntryPurpose } from "./msg.ts";

/**
 * A change to the composer's textarea. `set` replaces its text and moves the cursor, `splice`
 * replaces the range `from` to `to` with `text` and puts the cursor after it, and `focus` focuses it.
 */
export type ComposerOp =
  | { readonly kind: "set"; readonly text: string; readonly cursor: number }
  | { readonly kind: "splice"; readonly from: number; readonly to: number; readonly text: string }
  | { readonly kind: "focus" };

interface CallWith<M extends Method, Meta = null> {
  readonly kind: "call";
  readonly method: M;
  readonly params: Params<M>;
  /** What the model needs back with the result to place it, such as the generation it asked in. */
  readonly reply: Meta;
}

/**
 * A server call whose result comes back to the model as a `replied` fact. A stream method's
 * result is its first event. `work.list` comes back as a `work-event` fact instead.
 */
export type RepliedCall =
  | CallWith<"turns.list", { readonly generation: number }>
  | CallWith<"work.list", { readonly generation: number }>
  | CallWith<"entries.read", { readonly purpose: EntryPurpose }>
  | CallWith<"entries.list">
  | CallWith<"catalog.watch">
  | CallWith<"files.watch">
  | CallWith<"git.changes", { readonly run: IdRun }>
  | CallWith<"git.refs">
  | CallWith<"models.refresh">
  | CallWith<"runs.stop">;

/**
 * A server call. Without `reply`, the runner only makes the call and shows `done` as a notice
 * when it succeeds. With `reply`, it is a {@link RepliedCall}.
 */
export type CallEffect =
  | {
      readonly kind: "call";
      readonly method: Method;
      readonly params: object;
      readonly done: string | null;
      readonly reply?: undefined;
    }
  | ({ readonly done?: undefined } & RepliedCall);

/** Work the reducer asks for. The runner carries it out through the ports and dispatches what comes back. */
export type Effect =
  | { readonly kind: "follow"; readonly chat: IdChat }
  | { readonly kind: "watch-chats"; readonly limit: number }
  | {
      readonly kind: "watch-work";
      readonly chat: IdChat;
      readonly turn: IdEntry | null;
      readonly generation: number;
    }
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
