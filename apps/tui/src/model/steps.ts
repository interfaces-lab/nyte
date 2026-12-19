import type { Method, Params } from "@nyte-ai/sdk/server";
import {
  createMentionRanking,
  mentionPaths,
  rankSlashChoices,
  stopParams,
} from "@nyte-ai/sdk/view";
import type { MentionPath, RankedMention } from "@nyte-ai/sdk/view";
import { shownMentions } from "../lib/mentions.ts";
import type { Mentionable } from "../lib/mentions.ts";
import { liveRun, userTurns } from "./chat.ts";
import type { ChatView } from "./chat.ts";
import { NO_PASTES } from "./pastes.ts";
import { listDialog, offered } from "./dialogs.ts";
import type { Effect } from "./effect.ts";
import { chatFolder } from "./state.ts";
import type { Dialog, Notice, State } from "./state.ts";

export interface Step {
  readonly state: State;
  readonly effects: readonly Effect[];
}

export type List = Extract<Dialog, { readonly kind: "list" }>;

export const HELP = [
  "enter            send, or steer the run that is going",
  "ctrl+enter       queue the message until the run ends",
  "shift+enter      new line",
  "esc              stop the run, or close what is open",
  "esc esc          go back to an earlier message: the chat's branches",
  "ctrl+c           clear the message, or quit when it is empty",
  "@                mention a file from the chat's folder",
  "/                a command, or a skill of the chat's folder",
  "ctrl+k           every command",
  "ctrl+r           switch chat",
  "ctrl+q           waiting messages",
  "ctrl+o           show or hide the work: steps, thinking and tool output",
  "ctrl+home        read the earlier turns",
  "ctrl+g           write the message in your editor",
  "pgup pgdn        scroll, ctrl+end for the latest",
].join("\n");

export interface CompletionItem {
  readonly label: string;
  readonly detail: string;
  /** What picking it puts in the draft. */
  readonly insert: string;
  /** The palette command a built-in runs. A folder's command has none: it is completed, and runs when sent. */
  readonly action: string | null;
}

const BUILTINS = [
  { name: "help", description: "Show the keys", action: "help" },
  { name: "new", description: "Start a new chat", action: "new" },
  { name: "resume", description: "Resume a chat", action: "chats" },
  { name: "model", description: "Choose the model for new chats", action: "models" },
  { name: "settings", description: "Change settings, such as the theme", action: "settings" },
  {
    name: "login",
    description: "Sign in to a provider, or switch an agent on or off",
    action: "accounts",
  },
  { name: "edit", description: "Edit a message you sent", action: "messages" },
  { name: "tree", description: "Move to a chat branch", action: "tree" },
  { name: "fork", description: "Start a new chat from a message you sent", action: "fork" },
  { name: "clone", description: "Copy this chat into a new one", action: "clone" },
  { name: "compact", description: "Summarize the chat to free up context", action: "compact" },
  { name: "quit", description: "Quit Nyte", action: "quit" },
] as const;

export const stay = (state: State, ...effects: Effect[]): Step => ({ state, effects });

/**
 * A server call whose result the model doesn't read. When `done` is set, the screen shows it as a
 * notice once the call succeeds. A call whose result the model needs sets `reply` instead.
 */
export const call = <M extends Method>(
  method: M,
  params: Params<M>,
  done: string | null = null,
): Effect => ({
  kind: "call",
  method,
  params,
  done,
});

export const FOCUS: Effect = { kind: "composer", op: { kind: "focus" } };

/** `state` with an empty draft, no collapsed pastes and no open completion menu. Send {@link CLEAR} to empty the textarea too. */
export const emptied = (state: State): State => ({
  ...state,
  draft: "",
  cursor: 0,
  pastes: NO_PASTES,
  completion: null,
});

export const CLEAR: Effect = { kind: "composer", op: { kind: "set", text: "", cursor: 0 } };

const mentionRankers = new WeakMap<
  readonly string[],
  {
    readonly folder: string;
    readonly rank: (query: string) => readonly RankedMention<MentionPath>[];
  }
>();

function mentionRanker(
  folder: string,
  paths: readonly string[],
): (query: string) => readonly RankedMention<MentionPath>[] {
  const held = mentionRankers.get(paths);

  if (held !== undefined && held.folder === folder) return held.rank;
  const rank = createMentionRanking(mentionPaths(folder, paths));

  mentionRankers.set(paths, { folder, rank });

  return rank;
}

/**
 * The completion menu's rows, best match first. `@` offers the chat folder's files and folders.
 * `/` offers the folder's skills, and the built-in commands when the `/` starts the draft.
 */
export function completionItems(state: State): readonly CompletionItem[] {
  const { completion } = state;

  if (completion === null) return [];

  if (completion.trigger === "@") {
    const files = state.files;

    if (files === null) return [];

    return mentionRanker(
      files.folder,
      files.paths,
    )(completion.query).map(({ file }) => ({
      label: file.label,
      detail: file.displayPath,
      insert: `@${file.displayPath}`,
      action: null,
    }));
  }

  const choices: readonly {
    readonly id: string;
    readonly label: string;
    readonly description: string;
    readonly action: string | null;
  }[] = [
    ...BUILTINS.filter((builtin) => completion.from === 0 && offered(state, builtin.action)).map(
      (builtin) => ({
        id: `builtin:${builtin.name}`,
        label: builtin.name,
        description: builtin.description,
        action: builtin.action,
      }),
    ),
    ...(state.skills?.list ?? []).map((skill) => ({
      id: `skill:${skill.name}`,
      label: skill.name,
      description: skill.description,
      action: null,
    })),
  ];

  return rankSlashChoices(choices, completion.query).map((choice) => ({
    label: `/${choice.label}`,
    detail: choice.description,
    insert: `/${choice.label}`,
    action: choice.action,
  }));
}

/**
 * What Esc does in the composer. It does the first of these that applies: close the completion
 * menu, stop editing a message, stop the run that is going, or, on an empty draft, open the branch
 * tree on the second press.
 */
export function interrupt(state: State): Step {
  if (state.completion !== null) return stay({ ...state, completion: null });

  if (state.editing !== null) return stay({ ...emptied(state), editing: null }, CLEAR);
  const run = liveRun(state.chat.view);

  if (run !== null) {
    return stay(state, {
      kind: "call",
      method: "runs.stop",
      params: stopParams(state.chat.id, run),
      reply: null,
    });
  }

  if (state.draft !== "" || !state.chat.created) return stay(state);

  return state.escaped
    ? openTree({ ...state, escaped: false })
    : stay({
        ...state,
        escaped: true,
        notice: { tone: "dim", text: "Esc again to go back to an earlier message." },
      });
}

/** Opens the chat's branch tree and reads its entries. */
export function openTree(state: State): Step {
  return stay(
    {
      ...state,
      dialog: listDialog({ kind: "tree", tree: null, mine: false, folded: new Set() }),
      completion: null,
    },
    { kind: "call", method: "entries.list", params: { chat: state.chat.id }, reply: null },
  );
}

const DRAFT_IN_THE_WAY: Notice = {
  tone: "warning",
  text: "Send or clear the message you're writing first.",
};

/**
 * Puts one of the owner's messages in the composer to rewrite, reading it whole first when it was cut
 * or isn't on the transcript.
 */
export function beginEdit(state: State, turn: string): Step {
  if (state.draft !== "" && state.editing === null) {
    return stay({ ...state, dialog: null, notice: DRAFT_IN_THE_WAY }, FOCUS);
  }

  const found = userTurns(state.chat.view).find((candidate) => candidate.id === turn);

  if (found === undefined || found.clipped !== undefined) {
    return stay(
      { ...state, dialog: null, notice: { tone: "dim", text: "Reading the whole message…" } },
      {
        kind: "call",
        method: "entries.read",
        params: { chat: state.chat.id, entry: turn },
        reply: { purpose: "edit" },
      },
    );
  }

  return editWith(state, found.id, found.text ?? "");
}

/** Starts a new chat from the chat as it was before one of the owner's messages, with the message in its composer. */
export function beginFork(state: State, turn: string): Step {
  if (state.draft !== "") return stay({ ...state, dialog: null, notice: DRAFT_IN_THE_WAY }, FOCUS);

  return stay(
    { ...state, dialog: null, notice: { tone: "dim", text: "Forking the chat…" } },
    {
      kind: "call",
      method: "entries.read",
      params: { chat: state.chat.id, entry: turn },
      reply: { purpose: "fork" },
    },
  );
}

const NO_PATHS: ReadonlySet<string> = new Set();

const NO_SKILLS: ReadonlyMap<string, string> = new Map();

const pathSets = new WeakMap<readonly string[], ReadonlySet<string>>();

const skillMaps = new WeakMap<object, ReadonlyMap<string, string>>();

/** What the draft's mentions can name, as far as the chat folder's skills and files are read. */
export function mentionable(state: State): Mentionable {
  const files = state.files?.paths;
  const skills = state.skills?.list;
  let paths = files === undefined ? NO_PATHS : pathSets.get(files);
  let named = skills === undefined ? NO_SKILLS : skillMaps.get(skills);

  if (paths === undefined && files !== undefined) {
    paths = new Set(files);
    pathSets.set(files, paths);
  }

  if (named === undefined && skills !== undefined) {
    named = new Map(skills.map((skill) => [skill.name, skill.path]));
    skillMaps.set(skills, named);
  }

  return { folder: chatFolder(state), skills: named ?? NO_SKILLS, paths: paths ?? NO_PATHS };
}

/** Puts the text of a sent message in the composer to rewrite, with its mentions shown as typed. */
export function editWith(state: State, turn: string, sent: string): Step {
  const { text } = shownMentions(sent, chatFolder(state));

  return stay(
    {
      ...state,
      dialog: null,
      editing: turn,
      draft: text,
      cursor: text.length,
      pastes: NO_PASTES,
      completion: null,
    },
    { kind: "composer", op: { kind: "set", text, cursor: text.length } },
    FOCUS,
  );
}

/** Follows the work of every turn held: one read per turn, and a watch on the latest. */
export function followWork(chat: string, view: ChatView): readonly Effect[] {
  const latest = view.turns.at(-1);
  const generation = view.generation;

  return [
    ...view.turns
      .filter((turn) => turn !== latest)
      .map((turn): Effect => ({
        kind: "call",
        method: "work.list",
        params: { chat, turn: turn.id },
        reply: { generation },
      })),
    { kind: "watch-work", chat, turn: latest?.id ?? null, generation },
  ];
}

/** Shows tool output and diffs whole, or as previews again. */
export function toggleExpanded(state: State): Step {
  const expanded = !state.expanded;

  return readWhole({
    ...state,
    expanded,
    notice: { tone: "dim", text: expanded ? "Output expanded" : "Output collapsed" },
  });
}

/** While expanded, reads the whole output of each clipped tool call held that isn't read yet. */
export function readWhole(state: State, ...effects: Effect[]): Step {
  const view = state.chat.view;

  if (!state.expanded || view === null) return stay(state, ...effects);

  const unread = [
    ...new Set(
      [...view.work.values()]
        .flatMap((work) => work.steps)
        .flatMap((step) =>
          step.kind === "tool" &&
          step.clipped !== undefined &&
          step.result !== undefined &&
          !state.asked.has(step.result)
            ? [step.result]
            : [],
        ),
    ),
  ];

  return unread.length === 0
    ? stay(state, ...effects)
    : stay({ ...state, asked: new Set([...state.asked, ...unread]) }, ...effects, {
        kind: "read-whole",
        chat: state.chat.id,
        entries: unread,
      });
}

/** Reads the page of turns before the oldest one held. */
export function readEarlier(state: State): Step {
  const view = state.chat.view;

  if (view === null || view.earlier === null) return stay(state);

  return stay(state, {
    kind: "call",
    method: "turns.list",
    params: { chat: state.chat.id, before: view.earlier },
    reply: { generation: view.generation },
  });
}

export function discardSent(state: State): readonly Effect[] {
  const sent = state.unsent.filter((one) => one.state === "sent").map((one) => one.id);

  return sent.length === 0 ? [] : [{ kind: "discard", ids: sent }];
}
