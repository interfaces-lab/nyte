import type { IdChat, StoreItem, StoreQuestion } from "@nyte-ai/sdk/server";
import { drawQR } from "../lib/qr.ts";
import { basename, relativeTo } from "../lib/paths.ts";
import { readProgramStatus } from "../lib/program-status.ts";
import type { ProgramStatus } from "../lib/program-status.ts";
import { choices, headRun, liveRun, transcript } from "./chat.ts";
import type { Row } from "./chat.ts";
import { dialogFrame, dialogItems, modelInEffect } from "./dialogs.ts";
import type { DialogFrame, Item } from "./dialogs.ts";
import { mentionPaths } from "./reduce.ts";
import { chatFolder } from "./state.ts";
import type { Notice, State, Tone } from "./state.ts";

export type DialogModel =
  | (DialogFrame & {
      readonly kind: "list";
      readonly items: readonly Item[];
      readonly selected: number;
      readonly filter: string | null;
    })
  | (DialogFrame & { readonly kind: "wait" })
  | (DialogFrame & { readonly kind: "pair"; readonly qr: readonly string[] })
  | (DialogFrame & { readonly kind: "prompt"; readonly value: string; readonly secret: boolean })
  | (DialogFrame & { readonly kind: "text"; readonly text: string; readonly diff: boolean });

export interface ScreenModel {
  readonly rows: readonly Row[];
  readonly sending: readonly string[];
  readonly inbox: readonly StoreItem[];
  /** Waiting messages past the ones `inbox` holds. */
  readonly moreWaiting: number;
  readonly held: boolean;
  readonly question: { readonly question: StoreQuestion; readonly selected: number } | null;
  readonly mention: { readonly paths: readonly string[]; readonly selected: number } | null;
  readonly dialog: DialogModel | null;
  readonly placeholder: string;
  readonly editing: boolean;
  readonly working: "queued" | "running" | "stopping" | null;
  readonly notice: Notice | null;
  readonly footer: { readonly left: string; readonly right: string; readonly rightTone: Tone };
  readonly hints: string;
  readonly welcome: boolean;
  readonly toolsOpen: boolean;
  readonly folder: string;
  readonly title: string;
  readonly program: ProgramStatus;
  /** The chat a restarted terminal should reopen: null for a chat the server doesn't have yet. */
  readonly resume: IdChat | null;
  /** A letter is an action in the open dialog and not text for it. */
  readonly letters: boolean;
  /** Up and Down choose instead of moving the cursor. */
  readonly choosing: boolean;
}

export function deriveScreen(state: State): ScreenModel {
  const view = state.chat.view;
  const run = liveRun(view);
  const question = state.editing === null ? (view?.questions[0] ?? null) : null;
  const rows = transcript(view, state.toolsOpen);
  const paths = mentionPaths(state);
  const sending = state.unsent.filter((one) => one.chat === state.chat.id).map((one) => one.text);

  const working =
    run === null
      ? null
      : run.status === "queued" || run.status === "stopping"
        ? run.status
        : "running";

  return {
    rows,
    sending,
    inbox: view?.inbox ?? [],
    moreWaiting: Math.max(0, (view?.waiting ?? 0) - (view?.inbox.length ?? 0)),
    held: view?.info.held === true,
    question: question === null ? null : { question, selected: state.option },
    mention: state.mention === null ? null : { paths, selected: state.mention.selected },
    dialog: dialogModel(state),
    placeholder: placeholder(state, question, working !== null),
    editing: state.editing !== null,
    working,
    notice: state.notice,
    footer: footer(state),
    hints: hints(state, working !== null, question),
    welcome: rows.length === 0 && sending.length === 0 && !(state.chat.created && view === null),
    toolsOpen: state.toolsOpen,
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
      (state.mention !== null || (choices(question) !== null && state.draft === "")),
  };
}

function dialogModel(state: State): DialogModel | null {
  const { dialog } = state;

  if (dialog === null) return null;
  const frame = dialogFrame(state, dialog);

  if (dialog.kind === "prompt") {
    return { ...frame, kind: "prompt", value: dialog.value, secret: false };
  }

  if (dialog.kind === "login") {
    const step = dialog.step;

    if (step?.type === "paste") {
      return { ...frame, kind: "prompt", value: dialog.value, secret: step.secret === true };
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

function placeholder(state: State, question: StoreQuestion | null, working: boolean): string {
  if (state.editing !== null) return "Rewrite the message; the chat continues from it";

  if (question !== null) {
    return choices(question) === null
      ? "Type an answer"
      : "Enter answers with the option picked; typing steers the run";
  }

  return working ? "Steer the run" : "Ask anything";
}

function footer(state: State): ScreenModel["footer"] {
  const view = state.chat.view;
  const folder = chatFolder(state);
  const repository = state.git?.folder === folder ? state.git.repository : null;
  const fresh = !state.chat.created;
  const model = fresh ? modelInEffect(state) : (view?.info.model ?? null);

  const thinking = fresh ? (state.thinking ?? state.models?.default.thinking) : view?.info.thinking;

  const left = [
    basename(folder),
    repository?.branch ?? null,
    state.chat.created ? null : "new chat",
    model === null ? null : `${model.id}${thinking === undefined ? "" : ` ${thinking}`}`,
  ]
    .filter((part) => part !== null && part !== "")
    .join(" · ");

  switch (state.connection.kind) {
    case "connecting":
      return { left, right: "connecting to the Nyte server…", rightTone: "dim" };
    case "away":
      return { left, right: `no Nyte server: ${state.connection.reason}`, rightTone: "error" };
    case "refused":
      return { left, right: state.connection.message, rightTone: "error" };
    case "closed":
      return { left, right: "disconnected", rightTone: "dim" };
    case "open":
      return state.connection.sameSchema
        ? { left, right: state.connection.server.name, rightTone: "dim" }
        : {
            left,
            right: `${state.connection.server.name} runs another version: nyte server restart`,
            rightTone: "warning",
          };
    default: {
      const _exhaustive: never = state.connection;

      return _exhaustive;
    }
  }
}

function hints(state: State, working: boolean, question: StoreQuestion | null): string {
  if (state.mention !== null) return "↑↓ choose · tab insert · esc close";

  if (state.editing !== null) return "enter send the edit · esc keep the message as it was";

  if (choices(question) !== null && state.draft === "") return "↑↓ choose · enter answer";

  if (question !== null && choices(question) === null) return "enter answer";

  if (working) return "enter steer · ctrl+enter queue · esc stop · ctrl+k commands";

  return "enter send · @ files · ctrl+k commands · ctrl+r chats";
}

/** What the terminal is told this program is doing, in the Program Status Protocol's states. */
export function programStatus(state: State): ProgramStatus {
  const view = state.chat.view;
  const title = view === null || view.info.title === "" ? null : view.info.title;
  const question = view?.questions[0];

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

  if (question !== undefined) {
    return { state: "blocked", kind: "question", title, msg: question.text };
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
