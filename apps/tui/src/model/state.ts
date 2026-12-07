import type {
  ChatsRow,
  ChatsTree,
  ModelsGlance,
  ModelsStep,
  ModelsView,
  StoreModel,
  StoreThinking,
  IdChat,
  IdEntry,
  IdRun,
  TailscaleRequest,
  TailscaleStatus,
  WorkspaceChange,
  WorkspaceChanged,
  WorkspaceFile,
} from "@nyte-ai/sdk/server";
import type { ConnectionState, Unsent } from "@nyte-ai/sdk/connect";
import type { ChatView } from "./chat.ts";

export type Tone = "foreground" | "dim" | "ok" | "warning" | "error" | "accent" | "running";

export interface Notice {
  readonly tone: Tone;
  readonly text: string;
}

/** The chat on screen. It is `created` once the server has it, which a new chat is only after its first message. */
export interface OpenChat {
  readonly id: IdChat;
  readonly created: boolean;
  readonly view: ChatView | null;
}

export interface GitFacts {
  readonly folder: string;
  readonly repository: WorkspaceChange["repository"] | null;
  readonly files: ReadonlyMap<string, WorkspaceFile>;
}

export interface SearchMatch {
  readonly path: string;
  readonly line: number;
  readonly text: string;
}

export type ListPurpose =
  | { readonly kind: "commands" }
  | { readonly kind: "chats" }
  | { readonly kind: "tree"; readonly tree: ChatsTree | null }
  | { readonly kind: "messages" }
  | { readonly kind: "inbox" }
  | { readonly kind: "remote" }
  | { readonly kind: "models" }
  | { readonly kind: "thinking" }
  | { readonly kind: "accounts" }
  | { readonly kind: "provider"; readonly provider: string }
  | { readonly kind: "git"; readonly folder: string }
  | {
      readonly kind: "refs";
      readonly folder: string;
      readonly branches: readonly string[] | null;
      readonly current: string | null;
    }
  | {
      readonly kind: "search";
      readonly folder: string;
      readonly query: string;
      readonly matches: readonly SearchMatch[];
      readonly searching: boolean;
    }
  | {
      readonly kind: "changes";
      readonly run: IdRun;
      readonly folder: string;
      readonly old: string;
      readonly new: string;
      readonly files: readonly WorkspaceChanged[] | null;
      readonly undone: boolean;
    };

export type PromptPurpose =
  | { readonly kind: "rename" }
  | { readonly kind: "search"; readonly folder: string }
  | { readonly kind: "commit"; readonly folder: string }
  | { readonly kind: "branch"; readonly folder: string }
  | { readonly kind: "hostname" }
  | { readonly kind: "account-label"; readonly provider: string; readonly account: string };

export type Dialog =
  | {
      readonly kind: "list";
      readonly purpose: ListPurpose;
      /** Null for a list whose letters are actions and not a filter. */
      readonly filter: string | null;
      readonly selected: number;
    }
  | {
      readonly kind: "prompt";
      readonly purpose: PromptPurpose;
      readonly value: string;
      readonly back: Dialog | null;
    }
  | {
      /** A sign-in in progress. `step` is the latest thing the provider asked for. */
      readonly kind: "login";
      readonly id: string;
      readonly provider: string;
      readonly step: ModelsStep | null;
      readonly value: string;
      readonly selected: number;
    }
  | {
      /** A pairing code on show. `qr` is null until the server has made it; `ended` once it can't be used. */
      readonly kind: "pair";
      readonly qr: readonly string[] | null;
      readonly requests: readonly TailscaleRequest[];
      readonly ended: boolean;
    }
  | {
      readonly kind: "text";
      readonly title: string;
      readonly text: string;
      readonly diff: boolean;
      readonly back: Dialog | null;
    };

export interface Mention {
  /** Where the `@` is in the draft. */
  readonly from: number;
  readonly query: string;
  readonly selected: number;
}

export interface State {
  readonly cwd: string;
  readonly connection: ConnectionState;
  readonly focused: boolean;
  /** The chat list, newest change first. */
  readonly chats: readonly ChatsRow[];
  /** Older chats are left for `chats.list`. */
  readonly chatsMore: boolean;
  /** Set until the chat list arrives, when `--resume` opens the newest chat. */
  readonly resumeLatest: boolean;
  readonly chat: OpenChat;
  readonly draft: string;
  readonly cursor: number;
  /** The message the composer is rewriting, which Enter sends as an edit. */
  readonly editing: IdEntry | null;
  readonly unsent: readonly Unsent[];
  readonly dialog: Dialog | null;
  readonly notice: Notice | null;
  readonly mention: Mention | null;
  readonly files: { readonly folder: string; readonly paths: readonly string[] } | null;
  readonly git: GitFacts | null;
  readonly remote: TailscaleStatus | null;
  /** The owner's defaults and the providers that can answer, as `models.watch` last sent them. */
  readonly models: ModelsGlance | null;
  /** Every provider with its models and the owner's listings, read with `models.list` when a picker opens. */
  readonly catalog: ModelsView | null;
  /** The model and thinking level a new chat starts with. Null follows the server's default. */
  readonly model: StoreModel | null;
  readonly thinking: StoreThinking | null;
  /** Where a sign-in's browser is: on the server's machine, or elsewhere, which makes a provider give a code to copy. */
  readonly browser: "host" | "elsewhere";
  readonly option: number;
  /** The work of every turn is shown, read with `work.list` and followed for the latest turn. */
  readonly toolsOpen: boolean;
  /** The run whose end the user hasn't looked at yet, for the `done` status. */
  readonly unseen: IdRun | null;
}

export function initialState(options: {
  readonly cwd: string;
  readonly chat: IdChat;
  readonly created: boolean;
  readonly resumeLatest: boolean;
  readonly model: StoreModel | null;
  readonly thinking: StoreThinking | null;
  readonly browser: "host" | "elsewhere";
}): State {
  return {
    cwd: options.cwd,
    connection: { kind: "connecting" },
    focused: true,
    chats: [],
    chatsMore: false,
    resumeLatest: options.resumeLatest,
    chat: { id: options.chat, created: options.created, view: null },
    draft: "",
    cursor: 0,
    editing: null,
    unsent: [],
    dialog: null,
    notice: null,
    mention: null,
    files: null,
    git: null,
    remote: null,
    models: null,
    catalog: null,
    model: options.model,
    thinking: options.thinking,
    browser: options.browser,
    option: 0,
    toolsOpen: false,
    unseen: null,
  };
}

export function chatFolder(state: State): string {
  return state.chat.view?.info.folder ?? state.cwd;
}
