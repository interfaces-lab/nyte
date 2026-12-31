import type { ActivityRecord } from "../../src/server/client.ts";
import { expect, test } from "vitest";
import { answerParams } from "../../src/react/questions-state.ts";
import { dockView, questionFields, stepDock } from "../../src/view/question-dock.ts";
import type { DockEvent, DockOutcome, RequestDraft } from "../../src/view/question-dock.ts";

const ask: ActivityRecord = {
  id: "q1",
  app: "agent",
  state: "blocked",
  kind: "question",
  questions: [
    { question: "Which?", options: [{ label: "A" }, { label: "B" }] },
    { question: "How many?", options: [{ label: "One" }, { label: "Two" }], multiple: true },
  ],
};

function play(events: readonly DockEvent[]) {
  let drafts: readonly RequestDraft[] = [];
  let outcome: DockOutcome = { kind: "none" };

  for (const event of events) {
    const step = stepDock(requireView(drafts), drafts, event);

    drafts = step.drafts;
    outcome = step.outcome;
  }

  return { view: requireView(drafts), outcome };
}

function requireView(drafts: readonly RequestDraft[]) {
  const view = dockView([ask], drafts, { kind: "idle" });

  if (view === undefined) throw new Error("The dock shows the question.");

  return view;
}

const advance: DockEvent = { kind: "advance" };

const typed = (text: string): DockEvent => ({
  kind: "document",
  document: { text, selectionStart: text.length, selectionEnd: text.length },
});

test("Send waits on the last step until every question has an answer", () => {
  const first = play([{ kind: "select", label: "A" }]);

  expect(first.view.sendWaits).toBeUndefined();

  const last = play([{ kind: "select", label: "A" }, advance]);

  expect(last.view.last).toBe(true);
  expect(last.view.sendWaits).toBe("Choose or type an answer to every question first.");
});

test("sending with a question unanswered is blocked, not sent empty", () => {
  expect(play([advance, advance]).outcome).toEqual({ kind: "blocked" });
  expect(play([{ kind: "select", label: "A" }, advance, advance]).outcome).toEqual({
    kind: "blocked",
  });
});

test("Send goes once every question has a choice or a typed answer", () => {
  const sent = play([{ kind: "select", label: "A" }, advance, typed("three")]);

  expect(sent.view.sendWaits).toBeUndefined();
  expect(stepDock(sent.view, [], advance).outcome).toEqual({
    kind: "send",
    answers: [["A"], ["three"]],
  });

  expect(
    play([{ kind: "select", label: "A" }, advance, { kind: "select", label: "Two" }, advance])
      .outcome,
  ).toEqual({ kind: "send", answers: [["A"], ["Two"]] });
});

test("typing picks the typed answer, and a choice picked after it keeps the text", () => {
  const own = play([typed("C")]);

  expect(own.view.ownChosen).toBe(true);
  expect(own.view.answered).toEqual([true, false]);

  const switched = play([typed("C"), { kind: "select", label: "A" }]);

  expect(switched.view.ownChosen).toBe(false);
  expect(switched.view.document.text).toBe("C");
  expect(switched.view.chosen).toEqual(["A"]);

  const back = play([typed("C"), { kind: "select", label: "A" }, { kind: "select-own" }]);

  expect(back.view.ownChosen).toBe(true);
  expect(back.view.chosen).toEqual([]);

  const empty = play([{ kind: "select", label: "A" }, { kind: "select-own" }]);

  expect(empty.view.ownChosen).toBe(false);
  expect(empty.view.chosen).toEqual(["A"]);
});

test("a typed answer adds to the choices of a question that takes several", () => {
  const several = play([
    { kind: "select", label: "A" },
    advance,
    { kind: "select", label: "One" },
    typed("Six"),
    advance,
  ]);

  expect(several.view.ownChosen).toBe(true);
  expect(several.outcome).toEqual({ kind: "send", answers: [["A"], ["One", "Six"]] });
});

test("sending what is answered leaves the rest empty, and needs one answer", () => {
  expect(play([{ kind: "send-answered" }]).outcome).toEqual({ kind: "blocked" });
  expect(play([{ kind: "select", label: "B" }, { kind: "send-answered" }]).outcome).toEqual({
    kind: "send",
    answers: [["B"], []],
  });
});

test("dismissing needs no answer", () => {
  expect(play([{ kind: "dismiss" }]).outcome).toEqual({ kind: "send", answers: null });
});

test("with every question answered, only Submit is left on the last step", () => {
  const answered = [
    { kind: "select", label: "A" },
    advance,
    { kind: "select", label: "Two" },
  ] as const;

  expect(play(answered).view.leave).toBe("none");
  expect(play([...answered, { kind: "jump", index: 0 }]).view.leave).toBe("send-answered");
});

test("a way to dismiss among a question's actions is what Dismiss sends, not a choice", () => {
  const chosen: ActivityRecord = {
    id: "q2",
    app: "agent",
    state: "blocked",
    kind: "question",
    msg: "Red or blue?",
    actions: [
      { id: "option_0", label: "Red" },
      { id: "option_1", label: "Blue" },
      { id: "dismiss", label: "Dismiss" },
    ],
  };

  expect(questionFields(chosen)[0]?.options).toEqual([{ label: "Red" }, { label: "Blue" }]);
  expect(answerParams(chosen, null)).toEqual({ id: "q2", action: "dismiss" });
});
