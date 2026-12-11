import type {
  ActivityRecord,
  ChatsRow,
  ChatsTree,
  ModelsGlance,
  ModelsStep,
  ModelsView,
  ResourcesSkill,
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
import type { CallInputs } from "./transcript.ts";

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
  | {
      readonly kind: "tree";
      readonly tree: ChatsTree | null;
      /** Only the owner's messages are listed. */
      readonly mine: boolean;
      /** The entries whose branches are folded away. */
      readonly folded: ReadonlySet<string>;
    }
  | {
      /** The owner's messages, to rewrite one or to fork the chat from it. */
      readonly kind: "messages";
      readonly action: "edit" | "fork";
    }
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
    };

export type PromptPurpose =
  | { readonly kind: "rename" }
  | { readonly kind: "search"; readonly folder: string }
  | { readonly kind: "commit"; readonly folder: string }
  | { readonly kind: "branch"; readonly folder: string }
  | { readonly kind: "hostname" }
  | { readonly kind: "account-label"; readonly provider: string; readonly account: string }
  | { readonly kind: "secret"; readonly record: string };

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
      readonly url?: string;
      readonly code?: string;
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

export interface Completion {
  /** `@` offers the chat folder's files, folders and skills; `/` offers its skills, and at the start of the draft the built-in commands. */
  readonly trigger: "@" | "/";
  /** Where the trigger is in the draft. */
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
  readonly completion: Completion | null;
  readonly files: { readonly folder: string; readonly paths: readonly string[] } | null;
  /** The skills the chat's folder offers, as `catalog.read` answered. */
  readonly skills: { readonly folder: string; readonly list: readonly ResourcesSkill[] } | null;
  readonly git: GitFacts | null;
  readonly remote: TailscaleStatus | null;
  /** The owner's defaults and the providers that can answer, as `models.watch` last sent them. */
  readonly models: ModelsGlance | null;
  /** What is being done and waits on the owner, as `activity.watch` last sent it. */
  readonly activity: readonly ActivityRecord[];
  /** Every provider with its models and the owner's listings, read with `models.list` when a picker opens. */
  readonly catalog: ModelsView | null;
  /** The model and thinking level a new chat starts with. Null follows the server's default. */
  readonly model: StoreModel | null;
  readonly thinking: StoreThinking | null;
  /** Where a sign-in's browser is: on the server's machine, or elsewhere, which makes a provider give a code to copy. */
  readonly browser: "host" | "elsewhere";
  readonly option: number;
  /** Tool output and diffs are shown whole, not as previews. */
  readonly expanded: boolean;
  /** The input of each tool call read so far, by call ID, for the calls whose card draws it. */
  readonly inputs: CallInputs;
  /** The entries asked for, for their calls or their whole text, so each is read once. */
  readonly asked: ReadonlySet<string>;
  /** Tool output read whole while expanded, by the entry of the call's result. */
  readonly whole: ReadonlyMap<string, string>;
  /** The question put off with Esc, by its record's ID, which stays hidden until it is brought back or another comes. */
  readonly later: string | null;
  /** The run whose end the user hasn't looked at yet, for the `done` status. */
  readonly unseen: IdRun | null;
  /** Esc was pressed on an empty composer with nothing running, so the next Esc opens the branches. */
  readonly escaped: boolean;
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
    completion: null,
    files: null,
    skills: null,
    git: null,
    remote: null,
    models: null,
    activity: [],
    catalog: null,
    model: options.model,
    thinking: options.thinking,
    browser: options.browser,
    option: 0,
    expanded: false,
    inputs: new Map(),
    asked: new Set(),
    whole: new Map(),
    later: null,
    unseen: null,
    escaped: false,
  };
}

export function chatFolder(state: State): string {
  return state.chat.view?.info.folder ?? state.cwd;
}

/** What the open chat waits on the owner for: its first blocked record, put off with Esc or not. */
export function waitingOn(state: State): ActivityRecord | null {
  return (
    state.activity.find((record) => record.chat === state.chat.id && record.state === "blocked") ??
    null
  );
}

/** The question the run is waiting on, as the screen asks it: none while a message is rewritten or after Esc put it off. */
export function openQuestion(state: State): ActivityRecord | null {
  const question = waitingOn(state);

  return state.editing === null && question !== null && question.id !== state.later
    ? question
    : null;
}
