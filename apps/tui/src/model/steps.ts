import type { Method, Params } from "@nyte-ai/sdk/server";
import fuzzysort from "fuzzysort";
import { liveRun, userTurns } from "./chat.ts";
import type { ChatView } from "./chat.ts";
import type { Effect } from "./effect.ts";
import type { Dialog, State } from "./state.ts";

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
  "ctrl+c           clear the message, or quit when it is empty",
  "@                mention a file from the chat's folder",
  "ctrl+k           every command",
  "ctrl+r           switch chat",
  "ctrl+q           waiting messages",
  "ctrl+o           show or hide the work: steps, thinking and tool output",
  "ctrl+home        read the earlier turns",
  "ctrl+g           write the message in your editor",
  "pgup pgdn        scroll, ctrl+end for the latest",
].join("\n");

export const MENTION = /(?:^|\s)@([^\s@]*)$/u;

const MENTION_ROWS = 8;

export const stay = (state: State, ...effects: Effect[]): Step => ({ state, effects });

export const call = <M extends Method>(
  method: M,
  params: Params<M>,
  done: string | null = null,
  next: Effect | null = null,
): Effect => ({
  kind: "call",
  method,
  params,
  done,
  next,
});

export const FOCUS: Effect = { kind: "composer", op: { kind: "focus" } };

export const emptied = (state: State): State => ({ ...state, draft: "", cursor: 0, mention: null });

export const CLEAR: Effect = { kind: "composer", op: { kind: "set", text: "", cursor: 0 } };

export function mentionPaths(state: State): readonly string[] {
  const { mention, files } = state;

  if (mention === null || files === null) return [];

  if (mention.query === "") return files.paths.slice(0, MENTION_ROWS);

  return fuzzysort
    .go(mention.query, [...files.paths], { limit: MENTION_ROWS })
    .map((result) => result.target);
}

export function interrupt(state: State): Step {
  if (state.mention !== null) return stay({ ...state, mention: null });

  if (state.editing !== null) return stay({ ...emptied(state), editing: null }, CLEAR);
  const run = liveRun(state.chat.view);

  return run === null
    ? stay(state)
    : stay(state, call("runs.stop", { chat: state.chat.id, run: run.id }));
}

/** Puts one of the owner's messages in the composer to rewrite, reading it whole first when it was cut. */
export function beginEdit(state: State, turn: string): Step {
  const found = userTurns(state.chat.view).find((candidate) => candidate.id === turn);

  if (found === undefined) return stay(state);

  if (found.clipped !== undefined) {
    return stay(
      { ...state, dialog: null, notice: { tone: "dim", text: "Reading the whole message…" } },
      { kind: "read-entry", chat: state.chat.id, entry: found.id, purpose: "edit" },
    );
  }

  return editWith(state, found.id, found.text ?? "");
}

export function editWith(state: State, turn: string, text: string): Step {
  return stay(
    { ...state, dialog: null, editing: turn, draft: text, cursor: text.length, mention: null },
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
      .map((turn): Effect => ({ kind: "load-work", chat, turn: turn.id, generation })),
    { kind: "watch-work", chat, turn: latest?.id ?? null, generation },
  ];
}

/** Opens the work of every turn, or closes it and stops following the latest turn's. */
export function toggleWork(state: State): Step {
  const view = state.chat.view;

  if (!state.toolsOpen) {
    return stay(
      { ...state, toolsOpen: true },
      ...(view === null ? [] : followWork(state.chat.id, view)),
    );
  }

  return stay(
    {
      ...state,
      toolsOpen: false,
      chat: view === null ? state.chat : { ...state.chat, view: { ...view, work: new Map() } },
    },
    { kind: "watch-work", chat: state.chat.id, turn: null, generation: view?.generation ?? 0 },
  );
}

/** Reads the page of turns before the oldest one held. */
export function readEarlier(state: State): Step {
  const view = state.chat.view;

  if (view === null || view.earlier === null) return stay(state);

  return stay(state, {
    kind: "load-turns",
    chat: state.chat.id,
    before: view.earlier,
    generation: view.generation,
  });
}

export function discardSent(state: State): readonly Effect[] {
  const sent = state.unsent.filter((one) => one.state === "sent").map((one) => one.id);

  return sent.length === 0 ? [] : [{ kind: "discard", ids: sent }];
}
