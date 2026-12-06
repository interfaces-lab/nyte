import type { Method, Params } from "@nyte-ai/sdk/server";
import fuzzysort from "fuzzysort";
import { entryText, liveRun } from "./chat.ts";
import { userEntries } from "./dialogs.ts";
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
  "ctrl+o           show or hide tool output",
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
): Effect => ({
  kind: "call",
  method,
  params,
  done,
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

export function beginEdit(state: State, entry: string): Step {
  const found = userEntries(state.chat.view).find((candidate) => candidate.id === entry);

  if (found === undefined) return stay(state);
  const text = entryText(found);

  return stay(
    { ...state, dialog: null, editing: found.id, draft: text, cursor: text.length, mention: null },
    { kind: "composer", op: { kind: "set", text, cursor: text.length } },
    FOCUS,
  );
}
