import type { ActivityRecord, IdChat, StoreItem } from "@nyte-ai/sdk/server";
import { drawQR } from "../lib/qr.ts";
import { basename, relativeTo } from "../lib/paths.ts";
import { readProgramStatus } from "../lib/program-status.ts";
import type { ProgramStatus } from "../lib/program-status.ts";
import { tokenCount } from "../lib/format.ts";
import type { PowerlineState } from "../lib/format.ts";
import { THEME_CHOICES } from "../lib/theme.ts";
import type { ThemeChoice } from "../lib/theme.ts";
import { choices, headRun, liveRun } from "./chat.ts";
import { dialogFrame, dialogItems, modelInEffect } from "./dialogs.ts";
import type { DialogFrame, Item } from "./dialogs.ts";
import { draftMentions, shownMentions } from "../lib/mentions.ts";
import type { Span } from "../lib/mentions.ts";
import { completionItems } from "./reduce.ts";
import { mentionable } from "./steps.ts";
import type { CompletionItem } from "./steps.ts";
import { chatFolder, openQuestion, waitingOn } from "./state.ts";
import type { Notice, State, Tone } from "./state.ts";
import { deriveTranscript } from "./transcript.ts";
import type { TranscriptModel } from "./transcript.ts";

export interface Hint {
  readonly keycap: string;
  readonly label: string;
}

export interface QueueRow {
  readonly text: string;
  readonly place: "queued" | "attached" | "held";
}

export interface CompletionModel {
  readonly trigger: "@" | "/";
  readonly items: readonly CompletionItem[];
  readonly highlighted: number;
  readonly loading: boolean;
}

export type DialogModel =
  | (DialogFrame & {
      readonly kind: "list";
      readonly items: readonly Item[];
      readonly selected: number;
      readonly filter: string | null;
    })
  | (DialogFrame & { readonly kind: "wait" })
  | (DialogFrame & { readonly kind: "pair"; readonly qr: readonly string[] })
  | (DialogFrame & {
      readonly kind: "prompt";
      readonly value: string;
      readonly secret: boolean;
      readonly placeholder?: string;
    })
  | (DialogFrame & { readonly kind: "text"; readonly text: string; readonly diff: boolean });

export interface ScreenModel {
  readonly transcript: TranscriptModel;
  readonly expanded: boolean;
  readonly queue: readonly QueueRow[];
  readonly moreWaiting: number;
  readonly question: { readonly question: ActivityRecord; readonly selected: number } | null;
  readonly completion: CompletionModel | null;
  readonly mentions: readonly Span[];
  readonly dialog: DialogModel | null;
  readonly placeholder: string;
  readonly editing: boolean;
  readonly working: "queued" | "running" | "stopping" | "unresponsive" | null;
  readonly notice: Notice | null;
  readonly powerline: Partial<PowerlineState>;
  readonly connection: { readonly text: string; readonly tone: Tone } | null;
  readonly hints: readonly Hint[];
  readonly welcome: boolean;
  readonly folder: string;
  readonly title: string;
  readonly program: ProgramStatus;
  readonly resume: IdChat | null;
  readonly letters: boolean;
  readonly choosing: boolean;
  /** The owner's `terminal.theme` setting. */
  readonly theme: ThemeChoice;
}

export function deriveScreen(state: State): ScreenModel {
  const view = state.chat.view;
  const run = liveRun(view);
  const question = openQuestion(state);
  const transcript = deriveTranscript({
    view,
    asking: waitingOn(state) !== null,
    unsent: state.unsent.filter((one) => one.chat === state.chat.id),
    expanded: state.expanded,
    whole: state.whole,
    cwd: chatFolder(state),
    editing: state.editing,
  });

  const working =
    run === null
      ? null
      : run.status === "queued" || run.status === "stopping" || run.status === "unresponsive"
        ? run.status
        : "running";

  return {
    transcript,
    expanded: state.expanded,
    queue: (view?.inbox ?? []).map((item) =>
      queueRow(item, view?.info.held === true, chatFolder(state)),
    ),
    moreWaiting: Math.max(0, (view?.waiting ?? 0) - (view?.inbox.length ?? 0)),
    question:
      question === null || question.kind === "secret" ? null : { question, selected: state.option },
    completion: completion(state),
    mentions: draftMentions(state.draft, mentionable(state)),
    dialog: dialogModel(state),
    placeholder: placeholder(state, question, working !== null),
    editing: state.editing !== null,
    working,
    notice: state.notice,
    powerline: powerline(state),
    connection: connection(state),
    hints: hints(state, question),
    welcome: transcript.turns.length === 0 && !(state.chat.created && view === null),
    folder: chatFolder(state),
    title: view?.info.title ?? "",
    program: programStatus(state),
    resume: state.chat.created ? state.chat.id : null,
    letters:
      (state.dialog?.kind === "list" && state.dialog.filter === null) ||
      (state.dialog?.kind === "login" && state.dialog.step?.type !== "paste") ||
      state.dialog?.kind === "pair",
    choosing:
      state.dialog === null &&
      (state.completion !== null || (choices(question) !== null && state.draft === "")),
    theme:
      THEME_CHOICES.find(
        (choice) =>
          choice === state.settings.find((setting) => setting.id === "terminal.theme")?.value,
      ) ?? "auto",
  };
}

function queueRow(item: StoreItem, held: boolean, folder: string): QueueRow {
  return {
    text: shownMentions(item.text, folder).text.split("\n")[0] ?? "",
    place: held ? "held" : item.delivery === "steer" ? "attached" : "queued",
  };
}

function completion(state: State): CompletionModel | null {
  if (state.completion === null) return null;
  const items = completionItems(state);
  const { trigger, from } = state.completion;

  if (trigger === "/" && from > 0 && items.length === 0) return null;

  return {
    trigger,
    items,
    highlighted: state.completion.selected,
    loading: (trigger === "@" && state.files === null) || state.skills === null,
  };
}

function dialogModel(state: State): DialogModel | null {
  const { dialog } = state;

  if (dialog === null) return null;
  const frame = dialogFrame(state, dialog);

  if (dialog.kind === "prompt") {
    return {
      ...frame,
      kind: "prompt",
      value: dialog.value,
      secret: dialog.purpose.kind === "secret",
      ...(dialog.purpose.kind === "secret" ? { placeholder: "type or paste it here" } : {}),
      ...(dialog.purpose.kind === "pair-link" ? { placeholder: "nyte://pair?…" } : {}),
    };
  }

  if (dialog.kind === "joining") return { ...frame, kind: "wait" };

  if (dialog.kind === "login") {
    const step = dialog.step;

    if (step?.type === "paste") {
      return {
        ...frame,
        kind: "prompt",
        value: dialog.value,
        secret: step.secret === true,
        placeholder: step.placeholder,
      };
    }

    return step?.type === "choose"
      ? {
          ...frame,
          kind: "list",
          items: (step.options ?? []).map((option) => ({ id: option.id, label: option.label })),
          selected: dialog.selected,
          filter: null,
        }
      : { ...frame, kind: "wait" };
  }

  if (dialog.kind === "text") {
    return { ...frame, kind: "text", text: dialog.text, diff: dialog.diff };
  }

  if (dialog.kind === "pair") {
    return dialog.qr === null || dialog.ended
      ? { ...frame, kind: "wait" }
      : { ...frame, kind: "pair", qr: drawQR(dialog.qr) };
  }
  const items = dialogItems(state, dialog);

  return {
    ...frame,
    kind: "list",
    items,
    selected: Math.min(dialog.selected, Math.max(0, items.length - 1)),
    filter: dialog.filter,
  };
}

function placeholder(state: State, question: ActivityRecord | null, working: boolean): string {
  if (state.editing !== null) return "Rewrite the message; the chat continues from it";

  if (question !== null) {
    return choices(question) === null
      ? "Type an answer"
      : "Enter answers with the option picked; typing steers the run";
  }

  return working ? "Steer the run" : "Ask anything";
}

function powerline(state: State): Partial<PowerlineState> {
  const view = state.chat.view;
  const folder = chatFolder(state);
  const git = state.git?.folder === folder ? state.git : null;
  const fresh = !state.chat.created;
  const model = fresh
    ? modelInEffect(state)
    : (view?.info.model ?? state.models?.default.model ?? null);
  const thinking = fresh
    ? (state.thinking ?? state.models?.default.thinking)
    : (view?.info.thinking ?? state.models?.default.thinking);
  const branch = git?.repository?.branch;
  const used = fresh ? undefined : view?.info.context;
  const window =
    model === null
      ? undefined
      : state.models?.providers
          .find((provider) => provider.id === model.provider)
          ?.models.find((known) => known.id === model.id)?.context_window;
  const context =
    used === undefined
      ? undefined
      : window === undefined || window <= 0
        ? tokenCount(used)
        : `${tokenCount(used)}/${tokenCount(window)} ${String(Math.round((used / window) * 100))}%`;

  return {
    workspace: basename(folder),
    ...(branch === undefined || branch === null
      ? {}
      : { branch, dirty: (git?.files.size ?? 0) > 0 }),
    ...(model === null ? {} : { model: model.id }),
    ...(thinking === undefined ? {} : { effort: thinking }),
    ...(context === undefined ? {} : { context }),
    queued: view?.waiting ?? 0,
  };
}

function connection(state: State): ScreenModel["connection"] {
  const { host } = state;

  switch (state.connection.kind) {
    case "connecting":
      return {
        text: host === null ? "Connecting to the Nyte server…" : `Connecting to ${host}…`,
        tone: "dim",
      };
    case "away":
      return host === null
        ? { text: `No Nyte server: ${state.connection.reason}`, tone: "error" }
        : {
            text: `Can't reach ${host}: ${state.connection.reason.replace(/\.$/u, "")}. It may be asleep, or off the tailnet.`,
            tone: "error",
          };
    case "refused":
      return host !== null && state.connection.reason === "unpaired"
        ? { text: `This Mac isn't paired with ${host}`, tone: "warning" }
        : { text: state.connection.message, tone: "error" };
    case "closed":
      return { text: "Disconnected from the Nyte server", tone: "dim" };
    case "open":
      return state.connection.sameSchema
        ? null
        : {
            text:
              host === null
                ? `${state.connection.server.name} runs another version: nyte server restart`
                : `${host} runs another version of Nyte. Update the Mac that's behind so they match.`,
            tone: "warning",
          };
    default: {
      const _exhaustive: never = state.connection;

      return _exhaustive;
    }
  }
}

function hints(state: State, question: ActivityRecord | null): readonly Hint[] {
  if (state.completion !== null) {
    return [
      { keycap: "↑↓", label: "choose" },
      { keycap: "tab", label: "insert" },
      { keycap: "esc", label: "close" },
    ];
  }

  if (state.editing !== null) {
    return [
      { keycap: "enter", label: "send the edit" },
      { keycap: "esc", label: "keep the message as it was" },
    ];
  }

  if (choices(question) !== null && state.draft === "") {
    return [
      { keycap: "↑↓", label: "choose" },
      { keycap: "enter", label: "answer" },
    ];
  }

  if (question !== null && choices(question) === null) {
    return [{ keycap: "enter", label: "answer" }];
  }

  return state.expanded ? [{ keycap: "ctrl+o", label: "collapse" }] : [];
}

export function programStatus(state: State): ProgramStatus {
  const view = state.chat.view;
  const title = view === null || view.info.title === "" ? null : view.info.title;
  const question = waitingOn(state);

  if (
    state.remote?.auth_url !== undefined &&
    state.dialog?.kind === "list" &&
    state.dialog.purpose.kind === "remote"
  ) {
    return { state: "blocked", kind: "auth", title, msg: "Sign this server in to Tailscale" };
  }

  if (state.dialog?.kind === "login") {
    return { state: "blocked", kind: "auth", title, msg: `Sign in to ${state.dialog.provider}` };
  }

  if (question !== null) {
    return {
      state: "blocked",
      kind: question.kind === "secret" ? "auth" : (question.kind ?? "question"),
      title,
      msg: question.msg ?? "Needs an answer",
    };
  }

  const last = headRun(view);

  return {
    title,
    ...readProgramStatus({
      running: liveRun(view) !== null,
      last:
        last?.status === undefined || last.partial === true || !ENDED.has(last.status)
          ? null
          : {
              end:
                last.status === "completed" || last.status === "failed" ? last.status : "stopped",
              failure: last.error ?? null,
              seen: last.id !== state.unseen,
            },
    }),
  };
}

const ENDED = new Set(["completed", "failed", "stopped"]);

export function shownPath(folder: string, path: string): string {
  return relativeTo(folder, path);
}
