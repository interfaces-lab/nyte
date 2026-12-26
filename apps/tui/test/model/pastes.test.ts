import { expect, test } from "bun:test";
import type { Effect } from "../../src/model/effect.ts";
import type { Msg } from "../../src/model/msg.ts";
import { deriveScreen } from "../../src/model/screen.ts";
import type { State } from "../../src/model/state.ts";
import { play, newState } from "./state.ts";

const LOG = Array.from({ length: 12 }, (_, at) => `step ${String(at + 1)} ok`).join("\n");

const start = (): State => ({ ...newState({ created: true }), folderResolved: true });

function pasteAtCursor(state: State, text: string): Msg {
  return { kind: "paste", text, draft: state.draft, from: state.cursor, to: state.cursor };
}

function splice(effects: readonly Effect[]) {
  return effects.flatMap((effect) =>
    effect.kind === "composer" && effect.op.kind === "splice" ? [effect.op] : [],
  );
}

test("a long paste collapses to a label that stands for its text", () => {
  const { state, effects } = play(start(), pasteAtCursor(start(), `${LOG}\n`));

  expect(state.draft).toBe("[Pasted #1 · 12 lines] ");
  expect(state.cursor).toBe(state.draft.length);
  expect([...state.pastes]).toEqual([["[Pasted #1 · 12 lines]", LOG]]);
  expect(splice(effects)).toEqual([
    { kind: "splice", from: 0, to: 0, text: "[Pasted #1 · 12 lines] " },
  ]);
  expect(deriveScreen(state).mentions).toEqual([{ from: 0, to: 22, kind: "paste" }]);
});

test("pasting the same text again right after its label puts the text in its place", () => {
  const once = play(start(), pasteAtCursor(start(), LOG)).state;
  const { state, effects } = play(once, pasteAtCursor(once, LOG));

  expect(state.draft).toBe(`${LOG} `);
  expect(state.cursor).toBe(state.draft.length);
  expect(splice(effects)).toEqual([{ kind: "splice", from: 0, to: 23, text: `${LOG} ` }]);
  expect(deriveScreen(state).mentions).toEqual([]);
});

test("the same text pasted elsewhere, or other text after a label, gets a label of its own", () => {
  const once = play(start(), pasteAtCursor(start(), LOG)).state;
  const other = `${LOG}\nstep 13 ok`;
  const after = play(once, pasteAtCursor(once, other)).state;

  expect(after.draft).toBe("[Pasted #1 · 12 lines] [Pasted #2 · 13 lines] ");

  const away = play(once, { kind: "draft", text: `${once.draft}and `, cursor: 27 }).state;
  const again = play(away, pasteAtCursor(away, LOG)).state;

  expect(again.draft).toBe("[Pasted #1 · 12 lines] and [Pasted #2 · 12 lines] ");
});

test("the message sent and the text opened in an editor hold what was pasted", () => {
  const typed = play(start(), { kind: "draft", text: "explain ", cursor: 8 }).state;
  const pasted = play(typed, pasteAtCursor(typed, LOG)).state;

  const editor = play(pasted, { kind: "editor" }).effects;

  expect(editor).toContainEqual({ kind: "editor", text: `explain ${LOG} ` });

  const sent = play(pasted, { kind: "submit", delivery: "steer" });

  expect(sent.effects).toContainEqual(
    expect.objectContaining({ kind: "send", text: `explain ${LOG}` }),
  );
  expect(sent.state.draft).toBe("");
  expect(sent.state.pastes.size).toBe(0);
});

test("a label undo brings back still sends what was pasted", () => {
  const once = play(start(), pasteAtCursor(start(), LOG)).state;
  const expanded = play(once, pasteAtCursor(once, LOG)).state;
  const undone = play(expanded, { kind: "draft", text: once.draft, cursor: once.cursor }).state;

  expect(deriveScreen(undone).mentions).toEqual([{ from: 0, to: 22, kind: "paste" }]);
  expect(play(undone, { kind: "submit", delivery: "steer" }).effects).toContainEqual(
    expect.objectContaining({ kind: "send", text: LOG }),
  );
});

test("a paste of only whitespace sends nothing", () => {
  const pasted = play(start(), pasteAtCursor(start(), " \n".repeat(10))).state;
  const { effects } = play(pasted, { kind: "submit", delivery: "steer" });

  expect(pasted.pastes.size).toBe(1);
  expect(effects.some((effect) => effect.kind === "send")).toBe(false);
});

test("a label never matches text already in the draft or in what was pasted", () => {
  const typed = play(start(), {
    kind: "draft",
    text: "[Pasted #1 · 12 lines] ",
    cursor: 23,
  }).state;
  const { state } = play(typed, pasteAtCursor(typed, LOG));

  expect(state.draft).toBe("[Pasted #1 · 12 lines] [Pasted #2 · 12 lines] ");
  expect(deriveScreen(state).mentions).toEqual([{ from: 23, to: 45, kind: "paste" }]);

  const quoting = `see [Pasted #1 · 12 lines]\n${LOG.split("\n").slice(1).join("\n")}`;
  const once = play(start(), pasteAtCursor(start(), quoting)).state;
  const expanded = play(once, pasteAtCursor(once, quoting)).state;

  expect(once.draft).toBe("[Pasted #2 · 12 lines] ");
  expect(expanded.draft).toBe(`${quoting} `);
  expect(deriveScreen(expanded).mentions).toEqual([]);
});

test("text back from the external editor holds no labels", () => {
  const pasted = play(start(), pasteAtCursor(start(), LOG)).state;
  const { state } = play(pasted, { kind: "edited", text: `${LOG} edited` });

  expect(state.draft).toBe(`${LOG} edited`);
  expect(state.pastes.size).toBe(0);
});
