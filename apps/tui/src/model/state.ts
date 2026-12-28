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
import { chatModelChoice, openAsks, questionFields } from "@nyte-ai/sdk/view";
import type { ModelChoice, QuestionInfo } from "@nyte-ai/sdk/view";
import { NO_REFERENCES } from "../lib/mentions.ts";
import type { References } from "../lib/mentions.ts";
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
  readonly pastes: Pastes;
  readonly references: References;
  readonly editing: IdEntry | null;
  readonly unsent: readonly Unsent[];
  readonly dialog: Dialog | null;
  readonly notice: Notice | null;
  readonly completion: Completion | null;
  readonly files: { readonly folder: string; readonly paths: readonly string[] } | null;
  readonly skills: { readonly folder: string; readonly list: readonly ResourcesSkill[] } | null;
  readonly git: GitFacts | null;
  readonly remote: TailscaleStatus | null;
  readonly paired: readonly TailscalePairedDevice[];
  readonly host: string | null;
  readonly folderResolved: boolean;
  readonly models: ModelsView | null;
  readonly settings: readonly SettingsSetting[];
  readonly activity: readonly ActivityRecord[];
  readonly model: StoreModel | null;
  readonly thinking: StoreThinking | null;
  readonly browser: "host" | "elsewhere";
  readonly option: number;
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
    references: NO_REFERENCES,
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

/** The model and thinking level that answer the chat in front: the chosen ones until it is created, then its own. */
export function chatChoice(state: State): ModelChoice {
  const view = state.chat.view;

  return chatModelChoice(
    state.models?.default,
    state.chat.created
      ? { model: view?.info.model, thinking: view?.info.thinking }
      : { model: state.model ?? undefined, thinking: state.thinking ?? undefined },
  );
}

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

export interface ActiveQuestion {
  readonly record: ActivityRecord;
  readonly fields: readonly QuestionInfo[];
  readonly step: number;
  readonly field: QuestionInfo;
  readonly structured: boolean;
}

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
