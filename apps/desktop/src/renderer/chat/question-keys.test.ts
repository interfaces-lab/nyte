import { describe, expect, test } from "vitest";
import { questionKey } from "./question-keys.ts";
import type { QuestionKeyAction, QuestionKeySituation } from "./question-keys.ts";

const SITUATION: QuestionKeySituation = {
  from: "choice",
  blocked: false,
  multiple: false,
  picked: false,
};

const KEY = {
  key: "Enter",
  keyCode: 13,
  shiftKey: false,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  repeat: false,
  isComposing: false,
};

const PASS: QuestionKeyAction = { kind: "pass" };

const SWALLOW: QuestionKeyAction = { kind: "swallow" };

describe("questionKey", () => {
  test.each<{
    readonly name: string;
    readonly situation?: Partial<QuestionKeySituation>;
    readonly key: Partial<typeof KEY>;
    readonly action: QuestionKeyAction;
  }>([
    {
      name: "Down leaves Type your answer",
      situation: { from: "typed" },
      key: { key: "ArrowDown" },
      action: { kind: "move", step: 1 },
    },
    {
      name: "Up and Down outside the choices pass",
      situation: { from: "other" },
      key: { key: "ArrowDown" },
      action: PASS,
    },
    {
      name: "Left and Right never pick a radio",
      key: { key: "ArrowRight" },
      action: SWALLOW,
    },
    {
      name: "Left and Right move the caret in Type your answer",
      situation: { from: "typed" },
      key: { key: "ArrowLeft" },
      action: PASS,
    },
    {
      name: "Enter in Type your answer on a multiple-choice question does nothing",
      situation: { from: "typed", picked: true, multiple: true },
      key: {},
      action: SWALLOW,
    },
    { name: "Enter held down does nothing more", key: { repeat: true }, action: SWALLOW },
    { name: "Shift+Enter passes", key: { shiftKey: true }, action: PASS },
    {
      name: "Enter on a button passes, so the button presses",
      situation: { from: "other" },
      key: {},
      action: PASS,
    },
    {
      name: "Cmd+Enter sends what is answered from anywhere in the tray",
      situation: { from: "other" },
      key: { metaKey: true },
      action: { kind: "send-answered" },
    },
    {
      name: "Ctrl+Enter sends what is answered",
      key: { ctrlKey: true },
      action: { kind: "send-answered" },
    },
    { name: "Escape dismisses", key: { key: "Escape" }, action: { kind: "dismiss" } },
    { name: "Escape held down passes", key: { key: "Escape", repeat: true }, action: PASS },
    { name: "a composing key passes", key: { isComposing: true }, action: PASS },
    { name: "an IME key passes", key: { keyCode: 229 }, action: PASS },
    {
      name: "nothing is taken while the answers send",
      situation: { blocked: true },
      key: { metaKey: true },
      action: PASS,
    },
  ])("$name", ({ situation, key, action }) => {
    expect(questionKey({ ...SITUATION, ...situation }, { ...KEY, ...key })).toEqual(action);
  });
});
