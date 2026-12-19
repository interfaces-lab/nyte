import type {
  ActivityRecord,
  ChatsRow,
  ChatsTree,
  ModelsStep,
  ModelsView,
  ResourcesSkill,
  SettingsSetting,
  StoreModel,
  StoreThinking,
  IdChat,
  IdEntry,
  IdRun,
  TailscalePairedDevice,
  TailscaleRequest,
  TailscaleStatus,
  WorkspaceChange,
  WorkspaceChanged,
  WorkspaceFile,
} from "@nyte-ai/sdk/server";
import type { ConnectionState, Unsent } from "@nyte-ai/sdk/connect";
import { openAsks, questionFields } from "@nyte-ai/sdk/view";
import type { QuestionInfo } from "@nyte-ai/sdk/view";
import type { ChatView } from "./chat.ts";
import { NO_PASTES } from "./pastes.ts";
import type { Pastes } from "./pastes.ts";

export type Tone = "foreground" | "dim" | "ok" | "warning" | "error" | "accent" | "running";

export interface Notice {
  readonly tone: Tone;
  readonly text: string;
}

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
      readonly mine: boolean;
      readonly folded: ReadonlySet<string>;
    }
  | {
      readonly kind: "messages";
      readonly action: "edit" | "fork";
    }
  | { readonly kind: "inbox" }
  | { readonly kind: "remote" }
  | { readonly kind: "devices" }
  | { readonly kind: "models" }
  | { readonly kind: "thinking" }
  | { readonly kind: "settings" }
  | { readonly kind: "setting"; readonly id: string }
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
  | { readonly kind: "secret"; readonly record: string }
  | { readonly kind: "pair-link"; readonly error: string | null };

export type Dialog =
  | {
      readonly kind: "list";
      readonly purpose: ListPurpose;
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
      readonly kind: "login";
      readonly id: string;
      readonly provider: string;
      readonly step: ModelsStep | null;
      readonly url?: string;
      readonly openedUrls?: readonly string[];
      readonly code?: string;
      readonly value: string;
      readonly selected: number;
    }
  | {
      readonly kind: "pair";
      readonly qr: readonly string[] | null;
      readonly link: string | null;
      readonly requests: readonly TailscaleRequest[];
      readonly ended: boolean;
    }
  | { readonly kind: "joining"; readonly host: string | null; readonly code: string | null }
  | {
      readonly kind: "text";
      readonly title: string;
      readonly text: string;
      readonly diff: boolean;
      readonly back: Dialog | null;
    };

export interface Completion {
  readonly trigger: "@" | "/";
  readonly from: number;
  readonly query: string;
  readonly selected: number;
}

export const CHAT_PAGE = 50;

export interface State {
  readonly cwd: string;
  readonly connection: ConnectionState;
  readonly focused: boolean;
  readonly chats: readonly ChatsRow[];
  readonly chatsMore: boolean;
  readonly chatsLimit: number;
  readonly resumeLatest: boolean;
  readonly chat: OpenChat;
  readonly draft: string;
  readonly cursor: number;
  /** The text behind each collapsed paste in the draft. It stays until the draft is emptied, so undo can bring a label back. */
  readonly pastes: Pastes;
  readonly editing: IdEntry | null;
  readonly unsent: readonly Unsent[];
  readonly dialog: Dialog | null;
  readonly notice: Notice | null;
  readonly completion: Completion | null;
  readonly files: { readonly folder: string; readonly paths: readonly string[] } | null;
  readonly skills: { readonly folder: string; readonly list: readonly ResourcesSkill[] } | null;
  readonly git: GitFacts | null;
  readonly remote: TailscaleStatus | null;
  /** The devices paired with this server, as server.pairing.watch last told. */
  readonly paired: readonly TailscalePairedDevice[];
  /** The server this TUI works on from another Mac, by the name people know it by; null on its own Mac. */
  readonly host: string | null;
  /** Where on the server new work starts is settled; a remote TUI settles it once connected. */
  readonly folderResolved: boolean;
  readonly models: ModelsView | null;
  readonly settings: readonly SettingsSetting[];
  readonly activity: readonly ActivityRecord[];
  readonly model: StoreModel | null;
  readonly thinking: StoreThinking | null;
  readonly browser: "host" | "elsewhere";
  readonly option: number;
  /**
   * The answers given so far to a question with several steps, sent together after the last one.
   * `record` is the activity record they answer, and `values` holds one list of choices per step.
   */
  readonly answers: {
    readonly record: string;
    readonly values: readonly (readonly string[])[];
  } | null;
  readonly expanded: boolean;
  readonly asked: ReadonlySet<string>;
  readonly whole: ReadonlyMap<string, string>;
  readonly later: string | null;
  readonly unseen: IdRun | null;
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
  readonly host: string | null;
  readonly notice?: Notice;
}): State {
  return {
    cwd: options.cwd,
    connection: { kind: "connecting" },
    focused: true,
    chats: [],
    chatsMore: false,
    chatsLimit: CHAT_PAGE,
    resumeLatest: options.resumeLatest,
    chat: { id: options.chat, created: options.created, view: null },
    draft: "",
    cursor: 0,
    pastes: NO_PASTES,
    editing: null,
    unsent: [],
    dialog: null,
    notice: options.notice ?? null,
    completion: null,
    files: null,
    skills: null,
    git: null,
    remote: null,
    paired: [],
    host: options.host,
    folderResolved: options.host === null,
    models: null,
    settings: [],
    activity: [],
    model: options.model,
    thinking: options.thinking,
    browser: options.browser,
    option: 0,
    answers: null,
    expanded: false,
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

/** The ask the open chat waits on, if any: a secret first, then an approval, then the first question. */
export function waitingOn(state: State): ActivityRecord | null {
  const asks = openAsks(state.activity, state.chat.id);

  return asks.secret ?? asks.approval ?? asks.questions[0] ?? null;
}

export function openQuestion(state: State): ActivityRecord | null {
  const question = waitingOn(state);

  return state.editing === null && question !== null && question.id !== state.later
    ? question
    : null;
}

/** The question the composer answers, at the step the person has reached. */
export interface ActiveQuestion {
  readonly record: ActivityRecord;
  /** Every question the record asks, in order. */
  readonly fields: readonly QuestionInfo[];
  /** The index in `fields` of the question being answered. */
  readonly step: number;
  /** The question being answered, `fields[step]`. */
  readonly field: QuestionInfo;
  /** Whether the record asks structured questions, which also take an answer typed in the composer. */
  readonly structured: boolean;
}

/** The open question and its current step, or null when the chat waits on no question or on a secret. */
export function activeQuestion(state: State): ActiveQuestion | null {
  const record = openQuestion(state);

  if (record === null || record.kind === "secret") return null;
  const fields = questionFields(record);
  const collected = state.answers?.record === record.id ? state.answers.values : [];
  const step = Math.min(collected.length, fields.length - 1);
  const field = fields[step];

  if (field === undefined) return null;

  return {
    record,
    fields,
    step,
    field,
    structured: (record.questions ?? []).length > 0,
  };
}
