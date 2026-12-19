import { findModel } from "@nyte-ai/sdk/view";
import {
  changesDialog,
  dialogItems,
  lastReply,
  listDialog,
  OLDER_CHATS,
  readModelKey,
  readThinking,
} from "./dialogs.ts";
import type { Effect } from "./effect.ts";
import type { DialogName } from "./msg.ts";
import { activeQuestion, CHAT_PAGE, chatFolder, openQuestion } from "./state.ts";
import type { Dialog, PromptPurpose, State } from "./state.ts";
import {
  beginEdit,
  beginFork,
  call,
  CLEAR,
  discardSent,
  emptied,
  FOCUS,
  HELP,
  interrupt,
  completionItems,
  openTree,
  readEarlier,
  stay,
  toggleExpanded,
} from "./steps.ts";
import { expandPastes } from "./pastes.ts";
import type { List, Step } from "./steps.ts";

function prompt(state: State, purpose: PromptPurpose, value = ""): Step {
  return stay({ ...state, dialog: { kind: "prompt", purpose, value, back: state.dialog } });
}

/** Opens the dialog `name` and starts any read it needs, such as the changes of the last run. */
export function open(state: State, name: DialogName): Step {
  const show = (dialog: Dialog, ...effects: Effect[]): Step =>
    stay({ ...state, dialog, completion: null }, ...effects);

  switch (name) {
    case "commands":
    case "chats":
    case "models":
    case "accounts":
    case "thinking":
    case "settings":
    case "inbox":
      return show(listDialog({ kind: name }));
    case "messages":
      return show(listDialog({ kind: "messages", action: "edit" }));
    case "fork":
      return show(listDialog({ kind: "messages", action: "fork" }));
    case "tree":
      return openTree(state);
    case "remote":
      return show(listDialog({ kind: "remote" }), { kind: "watch-remote", open: true });
    case "git":
      return show(listDialog({ kind: "git", folder: chatFolder(state) }));
    case "changes": {
      const dialog = changesDialog(state);

      if (dialog === null) {
        return stay({
          ...state,
          dialog: null,
          notice: { tone: "dim", text: "A run's changes can be reviewed once it has ended." },
        });
      }
      const { purpose } = dialog;

      return purpose.kind === "changes"
        ? show(dialog, {
            kind: "call",
            method: "git.changes",
            params: { folder: purpose.folder, old: purpose.old, new: purpose.new },
            reply: { run: purpose.run },
          })
        : show(dialog);
    }

    case "help":
      return show({ kind: "text", title: "Keys", text: HELP, diff: false, back: null });
    default: {
      const _exhaustive: never = name;

      return _exhaustive;
    }
  }
}

/**
 * Moves the selection of whatever is in front by `by` rows: the open dialog, the completion menu,
 * or the options of the open question. A move of one row wraps around the ends, and a longer one
 * stops at them.
 */
export function move(state: State, by: number): Step {
  const wrap = (index: number, count: number): number =>
    count === 0
      ? 0
      : Math.abs(by) > 1
        ? Math.max(0, Math.min(count - 1, index + by))
        : (index + by + count) % count;

  if (state.dialog?.kind === "list") {
    const count = dialogItems(state, state.dialog).length;

    return stay({
      ...state,
      dialog: { ...state.dialog, selected: wrap(state.dialog.selected, count) },
    });
  }

  if (state.dialog?.kind === "login") {
    const count = state.dialog.step?.options?.length ?? 0;

    return stay({
      ...state,
      dialog: { ...state.dialog, selected: wrap(state.dialog.selected, count) },
    });
  }

  if (state.dialog !== null) return stay(state);

  if (state.completion !== null) {
    const count = completionItems(state).length;

    return stay({
      ...state,
      completion: { ...state.completion, selected: wrap(state.completion.selected, count) },
    });
  }
  const options = activeQuestion(state)?.field.options ?? [];

  return options.length === 0
    ? stay(state)
    : stay({ ...state, option: wrap(state.option, options.length) });
}

export function typed(state: State, text: string): Step {
  const { dialog } = state;

  if (dialog?.kind === "prompt" || dialog?.kind === "login") {
    return stay({ ...state, dialog: { ...dialog, value: text } });
  }

  if (dialog?.kind === "list" && dialog.filter !== null && dialog.filter !== text) {
    return stay({ ...state, dialog: { ...dialog, filter: text, selected: 0 } });
  }

  return stay(state);
}

/**
 * Keeps the masked prompt up while the open question asks for a secret, and only then, so its
 * answer is never typed in the composer. Another dialog goes first; the prompt comes once it closes.
 */
export function promptSecret({ state, effects }: Step): Step {
  const question = openQuestion(state);
  const asking = question?.kind === "secret" ? question.id : null;
  const { dialog } = state;
  const shown =
    dialog?.kind === "prompt" && dialog.purpose.kind === "secret" ? dialog.purpose.record : null;

  if (shown === asking) return { state, effects };
  const gone: Step =
    shown === null
      ? { state, effects }
      : {
          state: { ...state, dialog: null },
          effects: asking === null ? [...effects, FOCUS] : effects,
        };

  if (asking === null || gone.state.dialog !== null) return gone;

  return {
    state: {
      ...gone.state,
      completion: null,
      dialog: {
        kind: "prompt",
        purpose: { kind: "secret", record: asking },
        value: "",
        back: null,
      },
    },
    effects: gone.effects,
  };
}

export function close(state: State): Step {
  const { dialog } = state;

  if (dialog === null) return stay(state);

  if (dialog.kind === "login") {
    return stay({ ...state, dialog: null }, call("accounts.cancel", { id: dialog.id }), FOCUS);
  }

  if (dialog.kind === "prompt" && dialog.purpose.kind === "secret") {
    return stay({ ...state, dialog: null, later: dialog.purpose.record, option: 0 }, FOCUS);
  }

  if (dialog.kind === "prompt" && dialog.purpose.kind === "pair-link") {
    return stay(state, { kind: "exit", code: 0 });
  }

  if (dialog.kind === "joining") {
    return stay(
      {
        ...state,
        dialog: {
          kind: "prompt",
          purpose: { kind: "pair-link", error: null },
          value: "",
          back: null,
        },
      },
      { kind: "join-cancel" },
    );
  }

  if (dialog.kind === "pair") {
    return stay(
      { ...state, dialog: null },
      { kind: "pair", open: false },
      ...(dialog.ended ? [] : [call("server.pairing.close", {})]),
      FOCUS,
    );
  }

  const back =
    dialog.kind !== "list"
      ? dialog.back
      : dialog.purpose.kind === "provider"
        ? listDialog({ kind: "accounts" })
        : dialog.purpose.kind === "devices"
          ? listDialog({ kind: "remote" })
          : null;

  const remote =
    dialog.kind === "list" && dialog.purpose.kind === "remote"
      ? [{ kind: "watch-remote", open: false } as const]
      : [];

  return stay({ ...state, dialog: back }, ...remote, ...(back === null ? [FOCUS] : []));
}

export function accept(state: State): Step {
  const { dialog } = state;

  if (dialog === null) return acceptCompletion(state);

  if (dialog.kind === "text") return close(state);

  if (dialog.kind === "login") return acceptLogin(state, dialog);

  if (dialog.kind === "pair") return answerPairing(state, dialog, "confirm");

  if (dialog.kind === "joining") return stay(state);

  if (dialog.kind === "prompt") return acceptPrompt(state, dialog);
  const item = dialogItems(state, dialog)[dialog.selected];

  return item === undefined ? stay(state) : acceptItem(state, dialog, item.id);
}

function acceptLogin(state: State, dialog: Extract<Dialog, { readonly kind: "login" }>): Step {
  const step = dialog.step;

  if (step?.type === "open" && step.url !== undefined) {
    return stay(state, { kind: "open-url", url: step.url });
  }

  if (step?.type === "paste" && dialog.value !== "") {
    return stay(
      { ...state, dialog: { ...dialog, step: null, value: "" } },
      call("accounts.answer", { id: dialog.id, value: dialog.value }),
    );
  }
  const option = step?.type === "choose" ? step.options?.[dialog.selected] : undefined;

  return option === undefined
    ? stay(state)
    : stay(
        { ...state, dialog: { ...dialog, step: null } },
        call("accounts.answer", { id: dialog.id, value: option.id }),
      );
}

function acceptCompletion(state: State): Step {
  const { completion } = state;
  const item = completionItems(state)[completion?.selected ?? 0];

  if (completion === null || item === undefined) return stay({ ...state, completion: null });

  if (item.action !== null) {
    const ran = runCommand(emptied(state), item.action);

    return stay(ran.state, CLEAR, ...ran.effects);
  }

  const inserted = `${item.insert} `;
  const text = `${state.draft.slice(0, completion.from)}${inserted}${state.draft.slice(state.cursor)}`;
  const cursor = completion.from + inserted.length;

  return stay(
    { ...state, draft: text, cursor, completion: null },
    {
      kind: "composer",
      op: { kind: "set", text, cursor },
    },
  );
}

function acceptPrompt(state: State, dialog: Extract<Dialog, { readonly kind: "prompt" }>): Step {
  const value = dialog.value.trim();
  const { purpose } = dialog;

  if (value === "" && purpose.kind !== "hostname") return stay(state);
  const back: State = { ...state, dialog: dialog.back };

  switch (purpose.kind) {
    case "secret":
      return stay(
        { ...state, dialog: null, later: purpose.record, option: 0 },
        call("activity.act", { id: purpose.record, text: dialog.value }),
        FOCUS,
      );
    case "rename":
      return stay(
        { ...state, dialog: null },
        call("chats.update", { chat: state.chat.id, title: value }),
        FOCUS,
      );
    case "search":
      return stay(
        {
          ...state,
          dialog: listDialog({
            kind: "search",
            folder: purpose.folder,
            query: value,
            matches: [],
            searching: true,
          }),
        },
        { kind: "search", folder: purpose.folder, query: value },
      );
    case "commit":
      return stay(
        back,
        call("git.commit", { folder: purpose.folder, message: value }, "Committed."),
      );
    case "branch":
      return stay(
        back,
        call(
          "git.branch",
          { folder: purpose.folder, name: value },
          `Switched to a new branch, ${value}.`,
        ),
      );
    case "hostname":
      return stay(back, call("server.tailscale.enable", value === "" ? {} : { hostname: value }));
    case "pair-link":
      return stay(
        { ...state, dialog: { kind: "joining", host: null, code: null } },
        { kind: "join", link: value },
      );
    case "account-label":
      return stay(
        back,
        call("accounts.rename", {
          provider: purpose.provider,
          account: purpose.account,
          label: value,
        }),
      );
    default: {
      const _exhaustive: never = purpose;

      return _exhaustive;
    }
  }
}

function acceptItem(state: State, dialog: List, id: string): Step {
  const { purpose } = dialog;
  const closed: State = { ...state, dialog: null };

  switch (purpose.kind) {
    case "commands":
      return runCommand(closed, id);
    case "chats":
      return chosenChat(state, closed, id);
    case "models": {
      const model = readModelKey(id);

      return stay(
        {
          ...closed,
          model,
          thinking: null,
          notice: {
            tone: "dim",
            text: state.chat.created
              ? `New chats will be answered by ${model.id}. This chat keeps its own model.`
              : `This chat will be answered by ${model.id}.`,
          },
        },
        FOCUS,
      );
    }

    case "thinking":
      return stay({ ...closed, thinking: readThinking(id) ?? null }, FOCUS);
    case "settings":
      return stay({ ...state, dialog: listDialog({ kind: "setting", id }) });
    case "setting": {
      const value: unknown = JSON.parse(id);

      return stay(
        { ...state, dialog: listDialog({ kind: "settings" }) },
        call("settings.set", { id: purpose.id, value }),
      );
    }
    case "accounts":
      return stay({ ...state, dialog: listDialog({ kind: "provider", provider: id }) });
    case "provider":
      return providerAction(state, purpose.provider, id);
    case "tree": {
      const node = purpose.tree?.nodes.find((candidate) => candidate.id === id);

      return node?.role === "user"
        ? beginEdit(state, id)
        : stay(closed, call("chats.move", { chat: state.chat.id, entry: id }), FOCUS);
    }

    case "messages":
      return purpose.action === "edit" ? beginEdit(state, id) : beginFork(state, id);
    case "inbox":
      return stay(state, call("inbox.remove", { chat: state.chat.id, item: id }));
    case "remote":
      return remoteAction(state, id);
    case "devices": {
      const device = state.paired.find((one) => one.key === id);

      return device === undefined
        ? stay(state)
        : stay(state, call("server.pairing.remove", { device: id }, `Removed ${device.name}.`));
    }
    case "git":
      return listKey(state, dialog, " ");
    case "refs":
      return stay(
        { ...state, dialog: listDialog({ kind: "git", folder: purpose.folder }) },
        call("git.checkout", { folder: purpose.folder, branch: id }, `Switched to ${id}.`),
      );
    case "search": {
      const text = `${state.draft}${state.draft === "" || state.draft.endsWith(" ") ? "" : " "}@${id} `;

      return stay(
        { ...closed, draft: text, cursor: text.length },
        {
          kind: "composer",
          op: { kind: "set", text, cursor: text.length },
        },
        FOCUS,
      );
    }

    case "changes":
      return stay(state, {
        kind: "load-patch",
        folder: purpose.folder,
        old: purpose.old,
        new: purpose.new,
        path: id,
      });
    default: {
      const _exhaustive: never = purpose;

      return _exhaustive;
    }
  }
}

function chosenChat(state: State, closed: State, id: string): Step {
  if (id === OLDER_CHATS) {
    const limit = state.chatsLimit + CHAT_PAGE;

    return stay({ ...state, chatsLimit: limit }, { kind: "watch-chats", limit });
  }

  return id === state.chat.id ? stay(closed, FOCUS) : openChat(closed, id);
}

/** Puts the chat `id`, which the server has, on screen in place of the open one. */
export function openChat(state: State, id: string): Step {
  const view = state.chat.view;

  return stay(
    {
      ...emptied(state),
      editing: null,
      unseen: null,
      chat: { id, created: true, view: null },
      asked: new Set(),
      whole: new Map(),
    },
    ...discardSent(state),
    CLEAR,
    { kind: "follow", chat: id },
    { kind: "watch-work", chat: state.chat.id, turn: null, generation: view?.generation ?? 0 },
    FOCUS,
  );
}

function providerAction(state: State, provider: string, id: string): Step {
  const colon = id.indexOf(":");
  const action = id.slice(0, colon);
  const target = id.slice(colon + 1);

  switch (action) {
    case "switch":
      return stay(
        state,
        call(
          "models.set_enabled",
          { provider, enabled: target === "on" },
          target === "on" ? "Switched on." : "Switched off.",
        ),
      );
    case "login":
      return stay(state, { kind: "login", provider, method: target, browser: state.browser });
    case "select":
      return stay(
        state,
        call("accounts.select", { provider, account: target }, "Switched account."),
      );
    case "remove":
      return stay(state, call("accounts.remove", { provider, account: target }, "Signed out."));
    case "rename":
      return prompt(state, { kind: "account-label", provider, account: target });
    default:
      return stay(state);
  }
}

/** Pairs the device that asked, or turns it away, once the person has compared the codes. */
export function answerPairing(
  state: State,
  dialog: Extract<Dialog, { readonly kind: "pair" }>,
  decision: "confirm" | "reject",
): Step {
  const asking = dialog.requests[0];

  if (asking === undefined || dialog.ended) return stay(state);

  if (decision === "reject") {
    return stay(
      { ...state, dialog: { ...dialog, requests: dialog.requests.slice(1) } },
      call("server.pairing.reject", { device: asking.device }, `Turned ${asking.name} away.`),
    );
  }

  return stay(
    { ...state, dialog: null },
    { kind: "pair", open: false },
    call("server.pairing.confirm", { device: asking.device }, `Paired ${asking.name}.`),
    FOCUS,
  );
}

function remoteAction(state: State, id: string): Step {
  const remote = state.remote;

  switch (id) {
    case "open":
      return remote?.auth_url === undefined
        ? stay(state)
        : stay(state, { kind: "open-url", url: remote.auth_url });
    case "copy-link":
      return remote?.auth_url === undefined
        ? stay(state)
        : stay(state, { kind: "copy", text: remote.auth_url });
    case "copy":
      return remote?.address === undefined
        ? stay(state)
        : stay(state, { kind: "copy", text: remote.address });
    case "enable":
      return stay(state, call("server.tailscale.enable", {}));
    case "disable":
      return stay(state, call("server.tailscale.disable", {}));
    case "logout":
      return stay(state, call("server.tailscale.logout", {}));
    case "hostname":
      return prompt(state, { kind: "hostname" }, remote?.hostname ?? "");
    case "devices":
      return stay({ ...state, dialog: listDialog({ kind: "devices" }) });
    case "pair":
      return stay(
        { ...state, dialog: { kind: "pair", qr: null, link: null, requests: [], ended: false } },
        { kind: "watch-remote", open: false },
        { kind: "pair", open: true },
      );
    default:
      return stay(state);
  }
}

function runCommand(state: State, id: string): Step {
  const view = state.chat.view;

  switch (id) {
    case "new":
      return stay(state, { kind: "new-chat", draft: "" });
    case "clone":
      return stay(
        { ...state, dialog: null, notice: { tone: "dim", text: "Cloning the chat…" } },
        { kind: "fork", chat: state.chat.id, entry: null, draft: "" },
      );
    case "rename":
      return prompt(state, { kind: "rename" }, view?.info.title ?? "");
    case "search":
      return prompt(state, { kind: "search", folder: chatFolder(state) });
    case "stop":
      return interrupt(state);
    case "question":
      return stay({ ...state, later: null, option: 0 }, FOCUS);
    case "compact":
      return stay(state, { kind: "compact", chat: state.chat.id }, FOCUS);
    case "deliver":
      return stay(state, call("inbox.deliver", { chat: state.chat.id }), FOCUS);
    case "tools": {
      const toggled = toggleExpanded(state);

      return stay(toggled.state, ...toggled.effects, FOCUS);
    }

    case "earlier": {
      const read = readEarlier(state);

      return stay(read.state, ...read.effects, FOCUS);
    }

    case "copy": {
      const reply = lastReply(view);

      if (reply === null) {
        return stay(
          { ...state, notice: { tone: "dim", text: "There is no reply to copy yet." } },
          FOCUS,
        );
      }

      return reply.clipped === undefined
        ? stay(
            { ...state, notice: { tone: "ok", text: "Copied the last reply." } },
            { kind: "copy", text: reply.text },
            FOCUS,
          )
        : stay(
            state,
            {
              kind: "call",
              method: "entries.read",
              params: { chat: state.chat.id, entry: reply.id },
              reply: { purpose: "copy" },
            },
            FOCUS,
          );
    }

    case "editor":
      return stay(state, { kind: "editor", text: expandPastes(state.draft, state.pastes) });
    case "quit":
      return stay(state, { kind: "exit", code: 0 });
    case "refresh-models":
      return stay(state, call("models.refresh", {}, "Downloaded the model catalog."), FOCUS);
    case "chats":
    case "models":
    case "thinking":
    case "settings":
    case "accounts":
    case "messages":
    case "fork":
    case "tree":
    case "inbox":
    case "changes":
    case "git":
    case "remote":
    case "help":
      return open(state, id);
    default:
      return stay(state, FOCUS);
  }
}

/**
 * Handles a key a list dialog binds for its selected row, such as `^s` to star a model.
 * A model's variant is starred or hidden through its base model.
 */
export function listKey(state: State, dialog: List, key: string): Step {
  const { purpose } = dialog;
  const selected = dialogItems(state, dialog)[dialog.selected]?.id;

  if (purpose.kind === "models" && selected !== undefined) {
    const model = readModelKey(selected);
    const listed = findModel(state.models ?? undefined, model);
    const base = listed === undefined ? model : { provider: model.provider, id: listed.model.id };
    const listing = state.models?.listings.find(
      (candidate) => candidate.model.provider === base.provider && candidate.model.id === base.id,
    );

    if (key === "^d") {
      return stay(
        state,
        call("models.set_default", { model }, `${model.id} is the default for new chats.`),
      );
    }

    if (key === "^s") {
      return stay(
        state,
        call("models.set_listing", { model: base, starred: listing?.starred !== true }),
      );
    }

    return key === "^x"
      ? stay(state, call("models.set_listing", { model: base, hidden: true }))
      : stay(state);
  }

  const level = purpose.kind === "thinking" && key === "^d" ? readThinking(selected) : undefined;

  if (level !== undefined) {
    return stay(
      state,
      call("models.set_default", { thinking: level }, `New chats think at ${level} by default.`),
    );
  }

  if (purpose.kind === "tree" && key === "^u") {
    const toggled: List = { ...dialog, purpose: { ...purpose, mine: !purpose.mine } };
    const items = dialogItems(state, toggled);
    const still = items.findIndex((item) => item.id === selected);

    return stay({
      ...state,
      dialog: { ...toggled, selected: still >= 0 ? still : Math.max(0, items.length - 1) },
    });
  }

  if (purpose.kind === "tree" && selected !== undefined) {
    if (key === "left" || key === "right") {
      const folded = new Set(purpose.folded);

      if (key === "left") folded.add(selected);
      else folded.delete(selected);

      return stay({ ...state, dialog: { ...dialog, purpose: { ...purpose, folded } } });
    }
  }

  if (purpose.kind === "inbox") {
    if (key === "x" && selected !== undefined) {
      return stay(state, call("inbox.remove", { chat: state.chat.id, item: selected }));
    }

    return key === "d"
      ? stay({ ...state, dialog: null }, call("inbox.deliver", { chat: state.chat.id }), FOCUS)
      : stay(state);
  }

  if (purpose.kind !== "git") return stay(state);
  const { folder } = purpose;
  const file = selected === undefined ? undefined : state.git?.files.get(selected);

  switch (key) {
    case " ":
      if (file === undefined) return stay(state);

      return stay(
        state,
        call(
          file.worktree === undefined && file.conflict === undefined ? "git.unstage" : "git.stage",
          {
            folder,
            paths: [file.path],
          },
        ),
      );
    case "a":
      return stay(
        state,
        call("git.stage", { folder, paths: [...(state.git?.files.keys() ?? [])] }),
      );
    case "d":
      return file === undefined
        ? stay(state)
        : stay(state, {
            kind: "load-patch",
            folder,
            old: file.worktree === undefined ? "HEAD" : "index",
            new: file.worktree === undefined ? "index" : "worktree",
            path: file.path,
          });
    case "c":
      return prompt(state, { kind: "commit", folder });
    case "b":
      return prompt(state, { kind: "branch", folder });
    case "p":
      return stay(
        { ...state, notice: { tone: "dim", text: "Pushing…" } },
        { kind: "push", folder },
      );
    case "o":
      return stay(
        {
          ...state,
          dialog: listDialog({ kind: "refs", folder, branches: null, current: null }),
        },
        { kind: "call", method: "git.refs", params: { folder }, reply: null },
      );
    default:
      return stay(state);
  }
}
