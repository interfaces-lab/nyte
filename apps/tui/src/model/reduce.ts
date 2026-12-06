import type { ChatsSummary, ModelsStep, WorkspaceFile } from "@nyte-ai/sdk/server";
import { applyChatEvent, choices, liveRun } from "./chat.ts";
import type { Effect } from "./effect.ts";
import type { Fact, Intent, Msg } from "./msg.ts";
import { accept, close, listKey, move, open, typed } from "./reduce-dialog.ts";
import { chatFolder } from "./state.ts";
import type { Dialog, Mention, State } from "./state.ts";
import { beginEdit, call, CLEAR, emptied, FOCUS, interrupt, MENTION, stay } from "./steps.ts";
import type { List, Step } from "./steps.ts";
import { userEntries } from "./dialogs.ts";

export type { Step } from "./steps.ts";
export { mentionPaths } from "./steps.ts";

export function reduce(state: State, msg: Msg): Step {
  switch (msg.kind) {
    case "link":
    case "focus":
    case "chats-event":
    case "chat-event":
    case "chat-missing":
    case "files":
    case "git-event":
    case "remote":
    case "models":
    case "login-started":
    case "login-step":
    case "blank":
    case "settled":
    case "notice":
    case "changes-loaded":
    case "text-loaded":
    case "refs-loaded":
    case "search-matches":
    case "search-done":
    case "restored":
    case "edited":
      return fact(state, msg);
    default:
      return intent(state, msg);
  }
}

function fact(state: State, msg: Fact): Step {
  switch (msg.kind) {
    case "link":
      return stay({ ...state, link: msg.state });
    case "focus":
      return stay({ ...state, focused: msg.focused, unseen: msg.focused ? null : state.unseen });
    case "chats-event":
      return chatsArrived(state, msg.event.snapshot === true, msg.event.chats);
    case "chat-event":
      return msg.chat === state.chat.id ? chatArrived(state, msg) : stay(state);
    case "chat-missing":
      return msg.chat === state.chat.id
        ? stay({ ...state, notice: { tone: "error", text: msg.message } })
        : stay(state);
    case "files":
      return stay({ ...state, files: { folder: msg.folder, paths: msg.paths } });
    case "git-event":
      return stay({ ...state, git: gitAfter(state, msg) });
    case "remote":
      return stay({ ...state, remote: msg.status });
    case "models":
      return stay({ ...state, models: msg.view });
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
    case "blank":
      return stay(
        {
          ...emptied(state),
          chat: { id: msg.chat, created: false, view: null },
          editing: null,
          dialog: null,
          sending: [],
          unseen: null,
        },
        CLEAR,
        FOCUS,
        { kind: "watch-git", folder: state.cwd },
      );
    case "settled": {
      const sending = state.sending.filter((sent) => sent.seq !== msg.seq);

      if (msg.failure === null) return stay({ ...state, sending });
      const restore = state.draft === "" && msg.chat === state.chat.id;

      return stay(
        {
          ...state,
          sending,
          notice: { tone: "error", text: msg.failure },
          draft: restore ? msg.text : state.draft,
        },
        ...(restore
          ? [
              {
                kind: "composer",
                op: { kind: "set", text: msg.text, cursor: msg.text.length },
              } as const,
            ]
          : []),
      );
    }

    case "notice":
      return stay({ ...state, notice: { tone: msg.tone, text: msg.text } });
    case "changes-loaded":
      return stay(
        withList(state, (dialog) => {
          const { purpose } = dialog;

          return purpose.kind === "changes" && purpose.run === msg.run
            ? { ...dialog, purpose: { ...purpose, files: msg.files } }
            : dialog;
        }),
      );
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
    case "refs-loaded":
      return stay(
        withList(state, (dialog) => {
          const { purpose } = dialog;

          return purpose.kind === "refs"
            ? {
                ...dialog,
                purpose: {
                  ...purpose,
                  branches: msg.refs.branches.map((branch) => branch.name),
                  current: msg.refs.branch ?? null,
                },
              }
            : dialog;
        }),
      );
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
    case "restored": {
      const count = msg.result.restored.length;
      const kept = msg.result.kept.length;

      const text = `${msg.undo ? "Put back" : "Undid"} ${String(count)} ${count === 1 ? "file" : "files"}${
        kept === 0
          ? ""
          : `; left ${String(kept)} alone because ${kept === 1 ? "it has" : "they have"} changed since`
      }.`;

      const next = withList(state, (dialog) => {
        const { purpose } = dialog;

        return purpose.kind === "changes" && purpose.run === msg.run
          ? { ...dialog, purpose: { ...purpose, undone: !msg.undo } }
          : dialog;
      });

      return stay({ ...next, notice: { tone: kept === 0 ? "ok" : "warning", text } });
    }

    case "edited":
      return stay(
        { ...state, draft: msg.text, cursor: msg.text.length },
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
  const next: State = { ...state, dialog: { ...dialog, step, value: "", selected: 0 } };

  return step.type === "open" && step.url !== undefined && state.browser === "host"
    ? stay(next, { kind: "open-url", url: step.url })
    : stay(next);
}

function withList(state: State, change: (dialog: List) => Dialog): State {
  return state.dialog?.kind === "list" ? { ...state, dialog: change(state.dialog) } : state;
}

function gitAfter(state: State, msg: Extract<Fact, { readonly kind: "git-event" }>): State["git"] {
  const from = msg.event.snapshot === true || state.git?.folder !== msg.folder ? null : state.git;
  const files = new Map<string, WorkspaceFile>(from?.files);

  for (const path of msg.event.removed) files.delete(path);

  for (const file of msg.event.files) files.set(file.path, file);

  return { folder: msg.folder, repository: msg.event.repository ?? null, files };
}

function chatsArrived(state: State, snapshot: boolean, changed: readonly ChatsSummary[]): Step {
  const ids = new Set(changed.map((row) => row.chat.id));

  const chats = [
    ...changed,
    ...(snapshot ? [] : state.chats.filter((row) => !ids.has(row.chat.id))),
  ].toSorted((a, b) => (a.chat.updated_at < b.chat.updated_at ? 1 : -1));

  if (!state.resumeLatest) return stay({ ...state, chats });
  const latest = chats.find((row) => row.chat.parent === undefined);

  if (latest === undefined) {
    return stay({
      ...state,
      chats,
      resumeLatest: false,
      notice: { tone: "dim", text: "There are no chats to continue yet, so this is a new one." },
    });
  }

  return stay(
    {
      ...state,
      chats,
      resumeLatest: false,
      chat: { id: latest.chat.id, created: true, view: null },
    },
    { kind: "follow", chat: latest.chat.id },
  );
}

function chatArrived(state: State, msg: Extract<Fact, { readonly kind: "chat-event" }>): Step {
  const before = state.chat.view;
  const view = applyChatEvent(before, msg.event);
  const was = liveRun(before);
  const ended = was !== null && liveRun(view) === null;
  const asked = view.questions.length > (before?.questions.length ?? 0);
  const folder = view.info.folder;
  const effects: Effect[] = [];

  if (folder !== undefined && state.git?.folder !== folder && before?.info.folder !== folder) {
    effects.push({ kind: "watch-git", folder });
  }

  if (!state.focused && (ended || asked)) {
    effects.push({
      kind: "notify",
      title: view.info.title === "" ? "Nyte" : view.info.title,
      body: asked ? (view.questions.at(-1)?.text ?? "Needs an answer") : "Finished",
    });
  }

  return stay(
    {
      ...state,
      chat: { id: state.chat.id, created: true, view },
      option: asked ? 0 : state.option,
      unseen: ended && !state.focused ? was.id : state.unseen,
    },
    ...effects,
  );
}

function intent(state: State, msg: Intent): Step {
  switch (msg.kind) {
    case "draft":
      return drafted(state, msg.text, msg.cursor);
    case "submit":
      return submit(state, msg.delivery);
    case "interrupt":
      return interrupt(state);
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

      return state.dialog?.kind === "list" ? listKey(state, state.dialog, msg.key) : stay(state);
    case "toggle-tools":
      return stay({ ...state, toolsOpen: !state.toolsOpen });
    case "edit-last": {
      const last = userEntries(state.chat.view).at(-1);

      return last === undefined ? stay(state) : beginEdit(state, last.id);
    }

    case "editor":
      return stay(state, { kind: "editor", text: state.draft });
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
  const found = MENTION.exec(text.slice(0, cursor));

  if (found === null) return stay({ ...state, draft: text, cursor, mention: null });
  const query = found[1] ?? "";
  const from = cursor - query.length - 1;

  const mention: Mention = {
    from,
    query,
    selected:
      state.mention?.from === from && state.mention.query === query ? state.mention.selected : 0,
  };

  const folder = chatFolder(state);

  return stay(
    { ...state, draft: text, cursor, mention },
    ...(state.files?.folder === folder ? [] : [{ kind: "list-files", folder } as const]),
  );
}

function submit(state: State, delivery: "steer" | "queue"): Step {
  const text = state.draft.trim();
  const question = state.editing === null ? state.chat.view?.questions[0] : undefined;

  if (question !== undefined && delivery === "steer") {
    const answer = { chat: state.chat.id, question: question.id };
    const options = choices(question);

    if (options !== null && text === "") {
      const option = options[state.option];

      return option === undefined
        ? stay(state)
        : stay(state, call("questions.answer", { ...answer, option: option.id }));
    }

    if (options === null && text !== "") {
      return stay(emptied(state), CLEAR, call("questions.answer", { ...answer, text }));
    }
  }

  if (text === "") return stay(state);
  const seq = state.nextSeq;

  const next: State = {
    ...emptied(state),
    editing: null,
    nextSeq: seq + 1,
    sending: [...state.sending, { seq, text }],
    notice: null,
  };

  if (state.editing !== null) {
    return stay(
      next,
      CLEAR,
      { kind: "edit", seq, chat: state.chat.id, entry: state.editing, text },
      {
        kind: "scroll",
        to: "latest",
      },
    );
  }

  return stay(
    next,
    CLEAR,
    {
      kind: "send",
      seq,
      chat: state.chat.id,
      create: state.chat.created
        ? null
        : { folder: state.cwd, model: state.model, thinking: state.thinking },
      text,
      delivery,
    },
    { kind: "scroll", to: "latest" },
  );
}
