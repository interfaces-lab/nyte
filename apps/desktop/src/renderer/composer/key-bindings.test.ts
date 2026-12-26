import { expect, test } from "vitest";
import type { ModelsView } from "@nyte-ai/sdk/server";
import {
  composerKey,
  enterBehavior,
  runningPreference,
  submissionDelivery,
} from "./key-bindings.ts";
import type { KeyAction, KeySituation } from "./key-bindings.ts";

test("while a run works, the placeholder and the send tooltip name what Enter does", () => {
  const steering = enterBehavior({ kind: "running", preference: "steer" }, true);
  const queueing = enterBehavior({ kind: "running", preference: "queue" }, false);

  expect(steering).toEqual({
    delivery: "steer",
    label: "Send Message",
    title: "Steer (Enter) · Queue (⌘Enter)",
    placeholder: "Steer without stopping",
  });
  expect(queueing).toEqual({
    delivery: "queue",
    label: "Send Message",
    title: "Queue (Enter) · Steer (Ctrl+Enter)",
    placeholder: "Queue for next turn",
  });
  expect(submissionDelivery("submit-alternate", steering.delivery)).toBe("queue");
  expect(submissionDelivery("submit-alternate", queueing.delivery)).toBe("steer");
});

test("Enter steers while a run works unless the chat's model, or the default without one, can't take a steer", () => {
  const model = (id: string, steer?: boolean) => ({
    id,
    name: id,
    context_window: 1,
    max_tokens: 1,
    ...(steer === undefined ? {} : { steer }),
  });
  const models: ModelsView = {
    connected: true,
    disabled: [],
    default: { model: { provider: "agents", id: "no-steer" } },
    listings: [],
    providers: [
      {
        id: "agents",
        name: "Agents",
        configured: true,
        sign_in: [],
        accounts: [],
        models: [model("steers"), model("no-steer", false)],
      },
    ],
  };

  expect(runningPreference(models, { provider: "agents", id: "steers" })).toBe("steer");
  expect(runningPreference(models, { provider: "agents", id: "no-steer" })).toBe("queue");
  expect(runningPreference(models, undefined)).toBe("queue");
  expect(runningPreference(undefined, undefined)).toBe("steer");
});

const PASS: KeyAction = { kind: "pass" };

const SITUATION: KeySituation = {
  from: "editor",
  disabled: false,
  submitting: false,
  editing: false,
  empty: false,
  steerQueued: false,
  answering: false,
  menuOpen: false,
  canStop: false,
  canRecall: false,
  recalling: false,
  canCycleMode: false,
};

const KEY = {
  key: "Enter",
  shiftKey: false,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  isComposing: false,
  keyCode: 13,
  repeat: false,
  defaultPrevented: false,
};

const QUEUED_EMPTY = { empty: true, steerQueued: true };

test.each<{
  readonly name: string;
  readonly situation: Partial<KeySituation>;
  readonly key: Partial<typeof KEY>;
  readonly action: KeyAction;
}>([
  {
    name: "Enter on an empty draft steers the next queued message",
    situation: QUEUED_EMPTY,
    key: {},
    action: { kind: "steer-queued" },
  },
  {
    name: "Up on an empty draft recalls the prompt before",
    situation: { empty: true, canRecall: true },
    key: { key: "ArrowUp" },
    action: { kind: "recall", direction: "older" },
  },
  {
    name: "Down on a recalled prompt goes on to the newer one",
    situation: { canRecall: true, recalling: true },
    key: { key: "ArrowDown" },
    action: { kind: "recall", direction: "newer" },
  },
  {
    name: "Up in the user's own text moves the caret",
    situation: { canRecall: true },
    key: { key: "ArrowUp" },
    action: PASS,
  },
  {
    name: "Enter with text sends it",
    situation: { steerQueued: true },
    key: {},
    action: { kind: "submit", action: "submit" },
  },
  {
    name: "Shift+Tab steps to the next mode",
    situation: { canCycleMode: true },
    key: { key: "Tab", shiftKey: true, keyCode: 9 },
    action: { kind: "cycle-mode" },
  },
  {
    name: "a held Shift+Tab steps once",
    situation: { canCycleMode: true },
    key: { key: "Tab", shiftKey: true, keyCode: 9, repeat: true },
    action: { kind: "swallow" },
  },
  {
    name: "Enter on an empty draft while disabled submits, which does nothing",
    situation: { ...QUEUED_EMPTY, disabled: true },
    key: {},
    action: { kind: "submit", action: "submit" },
  },
  {
    name: "Ctrl+Enter on an empty draft never steers the queue",
    situation: QUEUED_EMPTY,
    key: { ctrlKey: true },
    action: { kind: "submit", action: "submit-alternate" },
  },
  {
    name: "Enter while composing is the IME's",
    situation: {},
    key: { isComposing: true },
    action: PASS,
  },
  {
    name: "Escape cancels an edit",
    situation: { editing: true, canStop: true },
    key: { key: "Escape" },
    action: { kind: "cancel-edit" },
  },
  {
    name: "Escape while an edit saves is swallowed",
    situation: { editing: true, submitting: true },
    key: { key: "Escape" },
    action: { kind: "swallow" },
  },
  {
    name: "Escape with the menu open passes",
    situation: { editing: true, menuOpen: true },
    key: { key: "Escape" },
    action: PASS,
  },
  {
    name: "Escape stops answering before it stops the run",
    situation: { answering: true, canStop: true },
    key: { key: "Escape" },
    action: { kind: "stop-answering" },
  },
  {
    name: "Escape held down does nothing more",
    situation: { canStop: true },
    key: { key: "Escape", repeat: true },
    action: { kind: "swallow" },
  },
  {
    name: "Escape with no question being answered stops the run",
    situation: { canStop: true },
    key: { key: "Escape" },
    action: { kind: "stop" },
  },
  {
    name: "Ctrl+Alt+Up recalls an older prompt",
    situation: { canRecall: true },
    key: { key: "ArrowUp", ctrlKey: true, altKey: true },
    action: { kind: "recall", direction: "older" },
  },
  {
    name: "Ctrl+Alt+Up passes where recall is off",
    situation: { editing: true },
    key: { key: "ArrowUp", ctrlKey: true, altKey: true },
    action: PASS,
  },
  {
    name: "Escape from another control cancels an edit",
    situation: { from: "form", editing: true },
    key: { key: "Escape" },
    action: { kind: "cancel-edit" },
  },
  {
    name: "Escape the editor already handled passes the form",
    situation: { from: "form", editing: true },
    key: { key: "Escape", defaultPrevented: true },
    action: PASS,
  },
  {
    name: "Escape from another control with no edit passes",
    situation: { from: "form", canStop: true },
    key: { key: "Escape" },
    action: PASS,
  },
])("$name", (row) => {
  expect(composerKey({ ...SITUATION, ...row.situation }, { ...KEY, ...row.key })).toEqual(
    row.action,
  );
});
