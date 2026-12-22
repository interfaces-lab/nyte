import type { ConnectionState, Unsent } from "@nyte-ai/sdk/connect";
import type {
  ChatsRow,
  ChatsRunView,
  ChatsTree,
  ModelsStep,
  Result,
  WorkspaceFile,
} from "@nyte-ai/sdk/server";
import {
  chatModelChoice,
  completionTrigger,
  draftWithReturned,
  entryText,
  openAsks,
  readAlertSettings,
  runState,
  takenBack,
} from "@nyte-ai/sdk/view";
import { applyChatEvent, applyTurnsPage, applyWorkEvent, liveRun, userTurns } from "./chat.ts";
import type { ChatView } from "./chat.ts";
import { dialogItems } from "./dialogs.ts";
import { expandMentions, shownMentions } from "../lib/mentions.ts";
import type { Effect } from "./effect.ts";
import type { Fact, Intent, Msg, ReplyFact } from "./msg.ts";
import { expandPastes, NO_PASTES, pasteInto } from "./pastes.ts";
import type { Paste } from "./pastes.ts";
import {
  accept,
  answerPairing,
  close,
  listKey,
  move,
  open,
  openChat,
  promptSecret,
  typed,
} from "./reduce-dialog.ts";
import { activeQuestion, chatFolder, openQuestion } from "./state.ts";
import type { Dialog, Completion, State } from "./state.ts";
import {
  beginEdit,
  call,
  CLEAR,
  discardSent,
  editWith,
  emptied,
  FOCUS,
  followWork,
  interrupt,
  mentionable,
  readEarlier,
  readWhole,
  stay,
  toggleExpanded,
} from "./steps.ts";
import type { List, Step } from "./steps.ts";

export type { Step } from "./steps.ts";
export { completionItems } from "./steps.ts";

/**
 * Applies one message to the state. It is the only writer of {@link State} and does no I/O. It
 * returns the next state and the effects for the runner to carry out.
 */
export function reduce(state: State, msg: Msg): Step {
  return promptSecret(reduceMsg(state, msg));
}

function reduceMsg(state: State, msg: Msg): Step {
  switch (msg.kind) {
    case "interrupt":
    case "seen":
      return intent(state, msg);
    case "draft":
    case "paste":
    case "submit":
    case "cancel":
    case "open":
    case "move":
    case "accept":
    case "close":
    case "typed":
    case "key":
    case "toggle-tools":
    case "read-earlier":
    case "edit-last":
    case "editor":
    case "scroll":
      return intent(state.escaped ? { ...state, escaped: false } : state, msg);
    default:
      return fact(state, msg);
  }
}

function fact(state: State, msg: Fact): Step {
  switch (msg.kind) {
    case "connection":
      return connected(state, msg.state);
    case "focus":
      return stay({ ...state, focused: msg.focused, unseen: msg.focused ? null : state.unseen });
    case "chats-event":
      return chatsArrived(state, msg.event.chats, msg.event.more === true);
    case "chat-event":
      return msg.chat === state.chat.id ? landed(chatArrived(state, msg)) : stay(state);
    case "work-event":
      return workArrived(state, msg);
    case "replied":
      return replied(state, msg);
    case "chat-missing":
      return msg.chat === state.chat.id
        ? stay({ ...state, notice: { tone: "error", text: msg.message } })
        : stay(state);
    case "git-event":
      return stay({ ...state, git: gitAfter(msg) });
    case "whole-read":
      return wholeArrived(state, msg);
    case "pair-opened":
      return state.dialog?.kind === "pair"
        ? stay({ ...state, dialog: { ...state.dialog, qr: msg.qr, link: msg.link } })
        : stay(state);
    case "pairing": {
      const paired = { ...state, paired: msg.pairing.devices };

      return state.dialog?.kind === "pair" && state.dialog.qr !== null
        ? stay({
            ...paired,
            dialog: {
              ...state.dialog,
              requests: msg.pairing.window?.requests ?? [],
              ended: msg.pairing.window === undefined,
            },
          })
        : stay(paired);
    }
    case "join-host":
      return state.dialog?.kind === "joining"
        ? stay({ ...state, dialog: { ...state.dialog, host: msg.name } })
        : stay(state);
    case "join-code":
      return state.dialog?.kind === "joining"
        ? stay({ ...state, dialog: { ...state.dialog, code: msg.code } })
        : stay(state);
    case "join-failed":
      return state.dialog?.kind === "joining"
        ? stay({ ...state, dialog: pairLink(msg.text) })
        : stay(state);
    case "folder-resolved":
      return stay(
        {
          ...state,
          cwd: msg.folder,
          folderResolved: true,
          ...(state.notice?.text.startsWith("Still connecting to ") ? { notice: null } : {}),
        },
        ...(state.chat.created ? [] : [{ kind: "watch-git", folder: msg.folder } as const]),
      );
    case "chat-created":
      return state.chat.id === msg.chat
        ? stay(state, { kind: "follow", chat: msg.chat })
        : stay(state);
    case "send-refused": {
      const restore = msg.chat === state.chat.id && state.draft === "" ? msg.text : null;

      return stay(
        {
          ...state,
          notice: { tone: "error", text: msg.reason },
          ...(restore === null
            ? {}
            : { draft: restore, cursor: restore.length, pastes: NO_PASTES }),
        },
        ...(restore === null
          ? []
          : [
              {
                kind: "composer",
                op: { kind: "set", text: restore, cursor: restore.length },
              } as const,
            ]),
      );
    }
    case "pair-failed":
      return state.dialog?.kind === "pair"
        ? stay({ ...state, dialog: null, notice: { tone: "error", text: msg.text } }, FOCUS)
        : stay(state);
    case "remote":
      return stay({ ...state, remote: msg.status });
    case "models":
      return stay({ ...state, models: msg.view });
    case "settings":
      return stay({ ...state, settings: msg.settings });
    case "activity": {
      const seen = new Set(state.activity.map((record) => record.id));
      const asks = openAsks(msg.records, state.chat.id);
      const active = [asks.secret, asks.approval, ...asks.questions].filter(
        (record) => record !== undefined,
      );
      const asked = active.find((record) => !seen.has(record.id));
      const answers =
        state.answers !== null && active.some((record) => record.id === state.answers?.record)
          ? state.answers
          : null;
      const next = {
        ...state,
        activity: msg.records,
        option: asked === undefined ? state.option : 0,
        answers,
      };
      const title = state.chat.view?.info.title ?? "";

      const alerts = readAlertSettings(state.settings);

      return state.focused || asked === undefined || !alerts.notifications || !alerts.waiting
        ? stay(next)
        : stay(next, {
            kind: "notify",
            title: title === "" ? "Nyte" : title,
            body: asked.msg ?? "Needs an answer",
          });
    }
    case "login-started":
      return stay({
        ...state,
        dialog: {
          kind: "login",
          id: msg.id,
          provider: msg.provider,
          step: null,
          value: "",
          selected: 0,
        },
      });
    case "login-step":
      return loginStepped(state, msg.id, msg.step);
    case "forked":
      return openChat({ ...state, dialog: null, notice: null }, msg.chat);

    case "blank":
      return stay(
        {
          ...emptied(state),
          chat: { id: msg.chat, created: false, view: null },
          editing: null,
          dialog: null,
          unseen: null,
          asked: new Set(),
          whole: new Map(),
        },
        ...discardSent(state),
        CLEAR,
        FOCUS,
        ...(state.folderResolved ? [{ kind: "watch-git", folder: state.cwd } as const] : []),
        {
          kind: "watch-work",
          chat: state.chat.id,
          turn: null,
          generation: state.chat.view?.generation ?? 0,
        },
      );
    case "outbox":
      return outboxChanged(state, msg.unsent);

    case "notice":
      return stay({ ...state, notice: { tone: msg.tone, text: msg.text } });
    case "text-loaded":
      return stay({
        ...state,
        dialog: {
          kind: "text",
          title: msg.title,
          text: msg.text,
          diff: msg.diff,
          back: state.dialog,
        },
      });
    case "search-matches":
      return stay(
        withList(state, (dialog) => {
          const { purpose } = dialog;

          return purpose.kind === "search" && purpose.query === msg.query
            ? { ...dialog, purpose: { ...purpose, matches: [...purpose.matches, ...msg.matches] } }
            : dialog;
        }),
      );
    case "search-done":
      return stay(
        withList(state, (dialog) => {
          const { purpose } = dialog;

          return purpose.kind === "search" && purpose.query === msg.query
            ? { ...dialog, purpose: { ...purpose, searching: false } }
            : dialog;
        }),
      );
    case "edited":
      return stay(
        { ...state, draft: msg.text, cursor: msg.text.length, pastes: NO_PASTES },
        {
          kind: "composer",
          op: { kind: "set", text: msg.text, cursor: msg.text.length },
        },
      );
    default: {
      const _exhaustive: never = msg;

      return _exhaustive;
    }
  }
}

function replied(state: State, msg: ReplyFact): Step {
  switch (msg.method) {
    case "turns.list":
      return turnsArrived(state, msg);
    case "entries.read":
      return entryArrived(state, msg);
    case "entries.list":
      return msg.params.chat === state.chat.id ? treeArrived(state, msg.result) : stay(state);
    case "files.watch":
      return stay({
        ...state,
        files: { folder: msg.params.folder, paths: msg.result.files ?? [] },
      });
    case "catalog.watch":
      return stay({
        ...state,
        skills: { folder: msg.params.folder ?? chatFolder(state), list: msg.result.skills },
      });
    case "git.changes":
      return stay(
        withList(state, (dialog) =>
          dialog.purpose.kind === "changes" && dialog.purpose.run === msg.reply.run
            ? { ...dialog, purpose: { ...dialog.purpose, files: msg.result.files } }
            : dialog,
        ),
      );
    case "runs.stop": {
      const back = takenBack(msg.result);

      if (msg.params.chat !== state.chat.id || back === undefined) return stay(state);
      const draft = draftWithReturned(
        state.draft,
        shownMentions(back.text, chatFolder(state)).text,
      );

      return stay(
        { ...state, draft, cursor: draft.length },
        { kind: "composer", op: { kind: "set", text: draft, cursor: draft.length } },
      );
    }
    case "git.refs":
      return stay(
        withList(state, (dialog) =>
          dialog.purpose.kind === "refs"
            ? {
                ...dialog,
                purpose: {
                  ...dialog.purpose,
                  branches: msg.result.branches.map((branch) => branch.name),
                  current: msg.result.branch ?? null,
                },
              }
            : dialog,
        ),
      );
    case "models.refresh":
      return stay({ ...state, notice: { tone: "ok", text: refreshedModels(msg.result) } });
    default: {
      const _exhaustive: never = msg;

      return _exhaustive;
    }
  }
}

const NAMED_MODELS = 3;
const LIST = new Intl.ListFormat("en", { type: "conjunction" });

function changedModels(verb: string, models: readonly { readonly name: string }[]): string[] {
  const names = [...new Set(models.map((model) => model.name))];
  if (names.length === 0) return [];
  const shown = names.slice(0, NAMED_MODELS);
  const rest = names.length - shown.length;

  return [`${verb} ${LIST.format(rest > 0 ? [...shown, `${rest} more`] : shown)}.`];
}

function refreshedModels(result: Result<"models.refresh">): string {
  const parts = [
    ...changedModels("Added", result.added),
    ...changedModels("Removed", result.removed),
  ];

  return parts.length === 0 ? "No models were added or removed." : parts.join(" ");
}

function loginStepped(state: State, id: string, step: ModelsStep): Step {
  const { dialog } = state;

  if (dialog?.kind !== "login" || dialog.id !== id) return stay(state);

  if (step.type === "done") {
    return stay(
      { ...state, dialog: null, notice: { tone: "ok", text: `Signed in to ${dialog.provider}.` } },
      FOCUS,
    );
  }

  if (step.type === "failed") {
    return stay(
      {
        ...state,
        dialog: null,
        notice: {
          tone: "error",
          text: step.message ?? `The sign-in to ${dialog.provider} failed.`,
        },
      },
      FOCUS,
    );
  }
  const alreadyOpened = dialog.openedUrls ?? [];
  const shouldOpen =
    step.type === "open" &&
    step.url !== undefined &&
    !alreadyOpened.includes(step.url) &&
    state.browser === "host";
  const next: State = {
    ...state,
    dialog: {
      ...dialog,
      step,
      url: step.type === "open" ? step.url : step.type === "paste" ? dialog.url : undefined,
      openedUrls:
        shouldOpen && step.url !== undefined ? [...alreadyOpened, step.url] : alreadyOpened,
      code: step.type === "open" ? step.code : step.type === "paste" ? dialog.code : undefined,
      value: "",
      selected: 0,
    },
  };

  return shouldOpen && step.url !== undefined
    ? stay(next, { kind: "open-url", url: step.url })
    : stay(next);
}

function withList(state: State, change: (dialog: List) => Dialog): State {
  return state.dialog?.kind === "list" ? { ...state, dialog: change(state.dialog) } : state;
}

function gitAfter(msg: Extract<Fact, { readonly kind: "git-event" }>): State["git"] {
  const files = new Map<string, WorkspaceFile>();

  for (const file of msg.event.files) files.set(file.path, file);

  return { folder: msg.folder, repository: msg.event.repository ?? null, files };
}

function outboxChanged(state: State, unsent: readonly Unsent[]): Step {
  const refused = unsent.filter((one) => one.state === "refused");
  const kept = unsent.filter((one) => one.state !== "refused");
  const back = refused.find((one) => one.chat === state.chat.id);
  const restore = back !== undefined && state.draft === "" ? back.text : null;
  const last = refused.at(-1);

  return landed(
    stay(
      {
        ...state,
        unsent: kept,
        ...(last === undefined ? {} : { notice: { tone: "error", text: last.error.message } }),
        ...(restore === null ? {} : { draft: restore, cursor: restore.length, pastes: NO_PASTES }),
      },
      ...(refused.length === 0
        ? []
        : [{ kind: "discard", ids: refused.map((one) => one.id) } as const]),
      ...(restore === null
        ? []
        : [
            {
              kind: "composer",
              op: { kind: "set", text: restore, cursor: restore.length },
            } as const,
          ]),
    ),
  );
}

function pairLink(error: string | null): Dialog {
  return { kind: "prompt", purpose: { kind: "pair-link", error }, value: "", back: null };
}

function connected(state: State, connection: ConnectionState): Step {
  const next: State = { ...state, connection };
  if (connection.kind === "refused" && connection.reason === "unpaired" && state.host !== null) {
    return stay({ ...next, dialog: pairLink(null), completion: null });
  }

  return connection.kind === "open" && state.connection.kind !== "open" && !state.folderResolved
    ? stay(next, {
        kind: "resolve-folder",
        cwd: state.cwd,
        serverHome: connection.server.home,
      })
    : stay(next);
}

function landed({ state, effects }: Step): Step {
  if (!state.unsent.some((one) => one.state === "sent")) return { state, effects };
  const view = state.chat.view;
  const shown = new Set<string>([
    ...(view?.turns.map((turn) => turn.id) ?? []),
    ...(view?.waitingIds ?? []),
  ]);
  const arrived = state.unsent.filter((one) => one.state === "sent" && shown.has(one.id));

  if (arrived.length === 0) return { state, effects };

  return {
    state: { ...state, unsent: state.unsent.filter((one) => !arrived.includes(one)) },
    effects: [...effects, { kind: "discard", ids: arrived.map((one) => one.id) }],
  };
}

function bySequenceNewestFirst(a: ChatsRow, b: ChatsRow): number {
  const longer = b.sequence.length - a.sequence.length;

  if (longer !== 0) return longer;

  return a.sequence < b.sequence ? 1 : a.sequence > b.sequence ? -1 : 0;
}

function chatsArrived(state: State, rows: readonly ChatsRow[], more: boolean): Step {
  const chats = rows.toSorted(bySequenceNewestFirst);

  if (!state.resumeLatest) return stay({ ...state, chats, chatsMore: more });
  const latest = chats.find((row) => row.parent === undefined);

  if (latest === undefined) {
    return stay({
      ...state,
      chats,
      chatsMore: more,
      resumeLatest: false,
      notice: { tone: "dim", text: "There are no chats to continue yet, so this is a new one." },
    });
  }

  return stay(
    {
      ...state,
      chats,
      chatsMore: more,
      resumeLatest: false,
      chat: { id: latest.id, created: true, view: null },
    },
    { kind: "follow", chat: latest.id },
  );
}

function endAlert(run: ChatsRunView | undefined, state: State): string | null {
  const alerts = readAlertSettings(state.settings);

  if (!alerts.notifications) return null;

  switch (runState(run)) {
    case "completed":
      return alerts.done ? "Finished" : null;
    case "failed":
      return alerts.failed ? (run?.error ?? "Failed") : null;
    default:
      return null;
  }
}

function chatArrived(state: State, msg: Extract<Fact, { readonly kind: "chat-event" }>): Step {
  const before = state.chat.view;
  const view = applyChatEvent(before, msg.event);
  const was = liveRun(before);
  const ended = was !== null && liveRun(view) === null;
  const folder = view.info.folder;
  const effects: Effect[] = [];

  if (folder !== undefined && state.git?.folder !== folder && before?.info.folder !== folder) {
    effects.push({ kind: "watch-git", folder });
  }

  const told = ended && !state.focused ? endAlert(view.runs.get(was.id), state) : null;

  if (told !== null) {
    effects.push({
      kind: "notify",
      title: view.info.title === "" ? "Nyte" : view.info.title,
      body: told,
    });
  }

  effects.push(...workToFollow(state.chat.id, before, view));

  return stay(
    {
      ...state,
      chat: { id: state.chat.id, created: true, view },
      unseen: ended && !state.focused ? was.id : state.unseen,
    },
    ...effects,
  );
}

function workToFollow(chat: string, before: ChatView | null, view: ChatView): readonly Effect[] {
  if (before === null || before.generation !== view.generation) return followWork(chat, view);
  const was = before.turns.at(-1);
  const latest = view.turns.at(-1);

  if (latest === undefined || was?.id === latest.id) return [];
  const held = new Set(before.turns.map((turn) => turn.id));
  const generation = view.generation;

  const reads = view.turns
    .filter((turn) => turn !== latest && (!held.has(turn.id) || turn.id === was?.id))
    .map((turn): Effect => ({
      kind: "call",
      method: "work.list",
      params: { chat, turn: turn.id },
      reply: { generation },
    }));

  return [...reads, { kind: "watch-work", chat, turn: latest.id, generation }];
}

function viewFor(state: State, chat: string, generation: number): ChatView | null {
  const view = state.chat.view;

  return chat === state.chat.id && view !== null && view.generation === generation ? view : null;
}

function withView(state: State, view: ChatView): State {
  return { ...state, chat: { ...state.chat, view } };
}

function turnsArrived(
  state: State,
  msg: Extract<ReplyFact, { readonly method: "turns.list" }>,
): Step {
  const view = viewFor(state, msg.params.chat, msg.reply.generation);

  if (view === null || view.earlier !== msg.params.before) return stay(state);
  const reads = msg.result.turns.map((turn): Effect => ({
    kind: "call",
    method: "work.list",
    params: { chat: msg.params.chat, turn: turn.id },
    reply: { generation: msg.reply.generation },
  }));

  return stay(withView(state, applyTurnsPage(view, msg.result)), ...reads);
}

function workArrived(state: State, msg: Extract<Fact, { readonly kind: "work-event" }>): Step {
  const view = viewFor(state, msg.chat, msg.generation);

  if (view === null || !view.turns.some((turn) => turn.id === msg.turn)) return stay(state);
  const work = new Map(view.work);
  const turnWork = applyWorkEvent(msg.event);
  work.set(msg.turn, turnWork);

  return readWhole(withView(state, { ...view, work }));
}

function wholeArrived(state: State, msg: Extract<Fact, { readonly kind: "whole-read" }>): Step {
  if (msg.chat !== state.chat.id || msg.texts.length === 0) return stay(state);
  const whole = new Map(state.whole);

  for (const read of msg.texts) whole.set(read.entry, read.text);

  return stay({ ...state, whole });
}

function entryArrived(
  state: State,
  msg: Extract<ReplyFact, { readonly method: "entries.read" }>,
): Step {
  if (msg.params.chat !== state.chat.id) return stay(state);
  const { entry } = msg.result;
  const text = entryText(entry, undefined);

  if (msg.reply.purpose === "copy") {
    return stay(
      { ...state, notice: { tone: "ok", text: "Copied the last reply." } },
      { kind: "copy", text },
    );
  }
  if (msg.reply.purpose === "edit") return editWith({ ...state, notice: null }, entry.id, text);

  const draft = shownMentions(text, chatFolder(state)).text;
  const parent = entry.parent;

  return stay(
    state,
    parent === undefined
      ? { kind: "new-chat", draft }
      : { kind: "fork", chat: state.chat.id, entry: parent, draft },
  );
}

function treeArrived(state: State, tree: ChatsTree): Step {
  const dialog = state.dialog;

  if (dialog?.kind !== "list" || dialog.purpose.kind !== "tree") return stay(state);
  const filled: List = { ...dialog, purpose: { ...dialog.purpose, tree } };
  const selected = dialogItems(state, filled).findIndex((item) => item.id === tree.head);

  return stay({ ...state, dialog: { ...filled, selected: Math.max(0, selected) } });
}

function intent(state: State, msg: Intent): Step {
  switch (msg.kind) {
    case "draft":
      return drafted(state, msg.text, msg.cursor);
    case "paste":
      return pasted(state, msg);
    case "submit":
      return submit(state, msg.delivery);
    case "interrupt": {
      const question = openQuestion(state);

      return question === null
        ? interrupt(state)
        : stay({ ...state, later: question.id, option: 0, answers: null });
    }
    case "cancel":
      return state.draft === ""
        ? stay(state, { kind: "exit", code: 0 })
        : stay(emptied(state), CLEAR);
    case "open":
      return open(state, msg.dialog);
    case "move":
      return move(state, msg.by);
    case "accept":
      return accept(state);
    case "close":
      return close(state);
    case "typed":
      return typed(state, msg.text);
    case "key":
      if (state.dialog?.kind === "login") {
        const url = state.dialog.step?.url;

        return msg.key === "c" && url !== undefined
          ? stay(
              { ...state, notice: { tone: "ok", text: "Copied the sign-in link." } },
              { kind: "copy", text: url },
            )
          : stay(state);
      }

      if (state.dialog?.kind === "pair") {
        if (msg.key === "c" && !state.dialog.ended && state.dialog.link !== null) {
          return stay(
            { ...state, notice: { tone: "ok", text: "Copied the pairing link." } },
            { kind: "copy", text: state.dialog.link },
          );
        }

        return msg.key === "n" ? answerPairing(state, state.dialog, "reject") : stay(state);
      }

      return state.dialog?.kind === "list" ? listKey(state, state.dialog, msg.key) : stay(state);
    case "toggle-tools":
      return toggleExpanded(state);
    case "read-earlier":
      return readEarlier(state);
    case "edit-last": {
      const last = userTurns(state.chat.view).at(-1);

      return last === undefined ? stay(state) : beginEdit(state, last.id);
    }

    case "editor":
      return stay(state, { kind: "editor", text: expandPastes(state.draft, state.pastes) });
    case "scroll":
      return stay(state, { kind: "scroll", to: msg.to });
    case "seen":
      return state.unseen === null && state.notice === null
        ? stay(state)
        : stay({ ...state, unseen: null, notice: null });
    default: {
      const _exhaustive: never = msg;

      return _exhaustive;
    }
  }
}

function drafted(state: State, text: string, cursor: number): Step {
  const found = completionTrigger(text, cursor);

  if (found === undefined) return stay({ ...state, draft: text, cursor, completion: null });
  const trigger = found.kind;
  const query = found.query;
  const from = found.start;
  const same =
    state.completion?.trigger === trigger &&
    state.completion.from === from &&
    state.completion.query === query;

  const completion: Completion = {
    trigger,
    from,
    query,
    selected: same ? (state.completion?.selected ?? 0) : 0,
  };

  const folder = chatFolder(state);
  const next = { ...state, draft: text, cursor, completion };

  return stay(
    next,
    ...(state.skills?.folder === folder
      ? []
      : [{ kind: "call", method: "catalog.watch", params: { folder }, reply: null } as const]),
    ...(trigger === "/" || state.files?.folder === folder
      ? []
      : [{ kind: "call", method: "files.watch", params: { folder }, reply: null } as const]),
  );
}

function pasted(state: State, paste: Paste): Step {
  const edit = pasteInto(state.pastes, paste);
  const next = drafted({ ...state, pastes: edit.pastes }, edit.draft, edit.cursor);

  return stay(next.state, ...next.effects, {
    kind: "composer",
    op: { kind: "splice", from: edit.from, to: edit.to, text: edit.insert },
  });
}

function submit(state: State, delivery: "steer" | "queue"): Step {
  const written = state.draft.trim();
  const whole = expandPastes(written, state.pastes);
  const text = whole.trim() === "" ? "" : whole;
  const question = activeQuestion(state);

  if (question !== null && delivery === "steer") {
    const { record, fields, field, structured } = question;

    if (structured) {
      const picked = text !== "" ? text : field.options[state.option]?.label;

      if (picked === undefined) return stay(state);
      const collected = state.answers?.record === record.id ? state.answers.values : [];
      const values = [...collected, [picked]];
      const cleared = text === "" ? state : emptied(state);
      const effects = text === "" ? [] : [CLEAR];

      if (values.length < fields.length) {
        return stay({ ...cleared, option: 0, answers: { record: record.id, values } }, ...effects);
      }

      return stay(
        { ...cleared, option: 0, answers: null },
        ...effects,
        call("activity.act", { id: record.id, answers: values.map((one) => [...one]) }),
      );
    }

    const actions = record.actions ?? [];

    if (actions.length > 0 && text === "") {
      const option = actions[state.option];

      return option === undefined
        ? stay(state)
        : stay(state, call("activity.act", { id: record.id, action: option.id }));
    }

    if (actions.length === 0 && text !== "") {
      return stay(emptied(state), CLEAR, call("activity.act", { id: record.id, text }));
    }
  }

  if (text === "") return stay(state);

  if (!state.chat.created && !state.folderResolved) {
    return stay({
      ...state,
      notice: {
        tone: "dim",
        text: `Still connecting to ${state.host ?? "the server"}; send it again in a moment.`,
      },
    });
  }

  const sent = expandPastes(expandMentions(written, mentionable(state)), state.pastes);
  const next: State = { ...emptied(state), editing: null, notice: null };

  if (state.editing !== null) {
    return stay(
      next,
      CLEAR,
      { kind: "edit", chat: state.chat.id, entry: state.editing, text: sent },
      {
        kind: "scroll",
        to: "latest",
      },
    );
  }

  const choice = chatModelChoice(state.models?.default, {
    model: state.model ?? undefined,
    thinking: state.thinking ?? undefined,
  });

  return stay(
    next,
    CLEAR,
    {
      kind: "send",
      chat: state.chat.id,
      create: state.chat.created
        ? null
        : {
            folder: state.cwd,
            model: choice.model ?? null,
            thinking: choice.thinking ?? null,
          },
      text: sent,
      delivery,
    },
    ...(state.chat.created || choice.model === undefined
      ? []
      : [
          call("models.set_default", {
            model: choice.model,
            ...(choice.thinking === undefined ? {} : { thinking: choice.thinking }),
          }),
        ]),
    { kind: "scroll", to: "latest" },
  );
}
