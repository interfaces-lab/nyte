// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { ChatsRow } from "@nyte-ai/sdk/server";
import { MotionGlobalConfig } from "motion/react";
import { act } from "react";
import { afterEach, beforeEach, expect, test } from "vitest";
import {
  CHAT,
  buttonNamed,
  composerField,
  fakeConnection,
  mainComposer,
  mounted,
  press,
  render,
  rerender,
  settle,
  snapshot,
  submit,
  typeInComposer,
} from "./chat-screen-kit.tsx";
import type { Fake } from "./chat-screen-kit.tsx";
import { composerDrafts } from "../composer/drafts.ts";
import type { ChatScreenProps } from "./chat-screen.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  MotionGlobalConfig.skipAnimations = true;
  MotionGlobalConfig.useManualTiming = true;
});

afterEach(() => {
  for (const unmount of mounted.splice(0)) unmount();
  composerDrafts.forget(`chat:${CHAT}`);
  document.body.innerHTML = "";
});

const QUESTION = "run_1/question_1";

function question(multiple: boolean): ChatScreenProps["activityRecords"][number] {
  return {
    id: QUESTION,
    app: "agent",
    state: "blocked",
    kind: "question",
    title: "Database",
    chat: CHAT,
    questions: [
      {
        header: "Database",
        question: "Which database?",
        options: [{ label: "Postgres", description: "The one we run." }, { label: "SQLite" }],
        ...(multiple ? { multiple: true } : {}),
      },
    ],
  };
}

function choice(host: HTMLElement, label: string): HTMLInputElement {
  const input = [...host.querySelectorAll<HTMLLabelElement>("label")]
    .find((candidate) => candidate.textContent?.startsWith(label))
    ?.querySelector("input");

  if (input === undefined || input === null) throw new Error(`no choice ${label}`);

  return input;
}

async function choose(host: HTMLElement, label: string): Promise<void> {
  const input = choice(host, label);
  await act(async () => input.click());
}

function typedField(host: HTMLElement): HTMLInputElement {
  const field = host.querySelector<HTMLInputElement>('input[placeholder="Type your answer"]');

  if (field === null) throw new Error("no Type your answer field");

  return field;
}

function typedMark(host: HTMLElement): HTMLInputElement {
  const mark = host.querySelector<HTMLInputElement>('input[aria-label="Your answer"]');

  if (mark === null) throw new Error("no mark on Type your answer");

  return mark;
}

async function typeOwn(host: HTMLElement, text: string): Promise<void> {
  const field = typedField(host);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
}

async function focus(element: HTMLElement): Promise<void> {
  await act(async () => element.focus());
  await settle();
}

async function key(init: KeyboardEventInit): Promise<void> {
  await act(async () => {
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }),
    );
  });
  await settle();
}

function pointed(): string | undefined {
  const active = document.activeElement;

  if (active?.getAttribute("placeholder") === "Type your answer") return "typed";

  return (
    active?.closest("label")?.querySelector('[data-slot="questionnaire-choice-label"] > span')
      ?.textContent ?? undefined
  );
}

function questionText(host: HTMLElement): string | null | undefined {
  return host.querySelector('[data-part="ask/question"] h2')?.textContent;
}

function twoQuestions(
  first: { readonly multiple?: boolean } = {},
): ChatScreenProps["activityRecords"][number] {
  return {
    ...question(false),
    questions: [
      {
        question: "Which database?",
        options: [{ label: "Postgres" }, { label: "SQLite" }],
        ...first,
      },
      { question: "Which region?", options: [{ label: "East" }, { label: "West" }] },
    ],
  };
}

function submitButton(host: HTMLElement): HTMLButtonElement {
  const button = host.querySelector<HTMLButtonElement>('[data-testid="activity-submit"]');

  if (button === null) throw new Error("no Submit on the question card");

  return button;
}

function acted(fake: Fake): unknown[] {
  return fake.calls.filter((call) => call.method === "activity.act").map((call) => call.params);
}

const ORDINARY = "Add a follow-up";

function sent(fake: Fake): unknown[] {
  return fake.calls
    .filter((call) => call.method === "chats.send")
    .map((call) => call.params["text"]);
}

test("while a question is open the composer stays the follow-up composer, and every message is an ordinary one", async () => {
  const fake = fakeConnection({ snapshot: snapshot() });
  const host = await render(fake);
  await typeInComposer(host, "Then write the");
  await rerender(host, fake, { activityRecords: [question(false)] });

  expect(composerField(host).textContent).toBe("Then write the");
  expect(() => buttonNamed(host, "Type Answer")).toThrow();
  for (const message of ["Then write the release notes.", "Postgres 17 on the old box"]) {
    await typeInComposer(host, message);
    expect(buttonNamed(host, "Send Message")).toBeDefined();
    await submit(mainComposer(host));
  }

  expect(sent(fake)).toEqual(["Then write the release notes.", "Postgres 17 on the old box"]);
  expect(acted(fake)).toEqual([]);
  expect(host.querySelector('[data-testid="activity-card"]')).not.toBeNull();
  expect(composerField(host).dataset["placeholder"]).toBe(ORDINARY);
  expect(mainComposer(host).textContent).not.toContain("Answering");
});

test("Type your answer is the last choice: typing picks it, and Submit sends it without touching the message", async () => {
  const fake = fakeConnection({ snapshot: snapshot() });
  const host = await render(fake);
  await typeInComposer(host, "Then write the");
  await rerender(host, fake, { activityRecords: [question(false)] });

  const choices = host.querySelector('[data-slot="questionnaire-choices"]');
  expect(choices?.lastElementChild?.contains(typedField(host))).toBe(true);
  expect(typedMark(host).checked).toBe(false);

  await typeOwn(host, "  DuckDB  ");
  expect(typedMark(host).checked).toBe(true);
  await press(submitButton(host));

  expect(acted(fake)).toEqual([{ id: QUESTION, answers: [["DuckDB"]] }]);
  expect(sent(fake)).toEqual([]);
  expect(composerField(host).textContent).toBe("Then write the");
});

test("a typed answer replaces a single choice, a choice replaces it, and going back to the typed answer picks it again", async () => {
  const typedLast = fakeConnection({ snapshot: snapshot() });
  const typedHost = await render(typedLast, { activityRecords: [question(false)] });
  await choose(typedHost, "SQLite");
  await typeOwn(typedHost, "DuckDB");
  expect(choice(typedHost, "SQLite").checked).toBe(false);
  await press(submitButton(typedHost));

  const chosenLast = fakeConnection({ snapshot: snapshot() });
  const chosenHost = await render(chosenLast, { activityRecords: [question(false)] });
  await typeOwn(chosenHost, "DuckDB");
  await choose(chosenHost, "SQLite");
  expect(typedField(chosenHost).value).toBe("DuckDB");
  expect(typedMark(chosenHost).checked).toBe(false);
  await focus(typedField(chosenHost));
  expect(typedMark(chosenHost).checked).toBe(true);
  expect(choice(chosenHost, "SQLite").checked).toBe(false);
  await choose(chosenHost, "SQLite");
  await press(submitButton(chosenHost));

  expect(acted(typedLast)).toEqual([{ id: QUESTION, answers: [["DuckDB"]] }]);
  expect(acted(chosenLast)).toEqual([{ id: QUESTION, answers: [["SQLite"]] }]);
});

test("a typed answer joins the choices of a multiple-choice question", async () => {
  const fake = fakeConnection({ snapshot: snapshot() });
  const host = await render(fake, { activityRecords: [question(true)] });

  await choose(host, "Postgres");
  await typeOwn(host, "DuckDB");
  expect(typedMark(host).type).toBe("checkbox");
  expect(typedMark(host).checked).toBe(true);
  await press(submitButton(host));

  expect(acted(fake)).toEqual([{ id: QUESTION, answers: [["Postgres", "DuckDB"]] }]);
});

test("each question keeps its own typed answer", async () => {
  const fake = fakeConnection({ snapshot: snapshot() });
  const host = await render(fake, {
    activityRecords: [
      {
        ...question(false),
        questions: [{ question: "Which name?" }, { question: "Which region?" }],
      },
    ],
  });

  await typeOwn(host, "orders");
  await press(buttonNamed(host, "Next"));
  expect(typedField(host).value).toBe("");
  await typeOwn(host, "East");
  await press(buttonNamed(host, "Back"));
  expect(typedField(host).value).toBe("orders");
  await press(buttonNamed(host, "Next"));
  await press(submitButton(host));

  expect(acted(fake)).toEqual([{ id: QUESTION, answers: [["orders"], ["East"]] }]);
});

test("Up and Down move the pointer through the choices and Type your answer without picking, and number keys still pick", async () => {
  const fake = fakeConnection({ snapshot: snapshot() });
  const host = await render(fake, { activityRecords: [question(false)] });
  await focus(choice(host, "Postgres"));

  const moves: (string | undefined)[] = [];
  for (const arrow of ["ArrowDown", "ArrowDown", "ArrowDown", "ArrowUp", "ArrowUp"]) {
    await key({ key: arrow });
    moves.push(pointed());
  }

  expect(moves).toEqual(["SQLite", "typed", "Postgres", "typed", "SQLite"]);
  expect(choice(host, "Postgres").checked).toBe(false);
  expect(choice(host, "SQLite").checked).toBe(false);
  expect(typedMark(host).checked).toBe(false);

  await key({ key: "1" });
  expect(choice(host, "Postgres").checked).toBe(true);
  expect(acted(fake)).toEqual([]);
});

test("a pick alone never moves to the next question, by click, number key or Enter", async () => {
  const fake = fakeConnection({ snapshot: snapshot() });
  const host = await render(fake, { activityRecords: [twoQuestions()] });

  await choose(host, "SQLite");
  expect(questionText(host)).toBe("Which database?");
  expect(choice(host, "SQLite").checked).toBe(true);

  await focus(choice(host, "SQLite"));
  await key({ key: "1" });
  expect(questionText(host)).toBe("Which database?");
  expect(choice(host, "Postgres").checked).toBe(true);

  await key({ key: "ArrowDown" });
  await key({ key: "Enter" });
  expect(questionText(host)).toBe("Which database?");
  expect(choice(host, "SQLite").checked).toBe(true);
  expect(acted(fake)).toEqual([]);
});

test("Enter on the picked single choice does Next, and on the last question Submit", async () => {
  const fake = fakeConnection({ snapshot: snapshot() });
  const host = await render(fake, { activityRecords: [twoQuestions()] });
  await focus(choice(host, "Postgres"));

  await key({ key: "ArrowDown" });
  await key({ key: "Enter" });
  expect(questionText(host)).toBe("Which database?");
  await key({ key: "Enter" });
  expect(questionText(host)).toBe("Which region?");
  expect(pointed()).toBe("East");
  expect(acted(fake)).toEqual([]);

  await key({ key: "ArrowDown" });
  await key({ key: "Enter" });
  expect(acted(fake)).toEqual([]);
  await key({ key: "Enter" });
  expect(acted(fake)).toEqual([{ id: QUESTION, answers: [["SQLite"], ["West"]] }]);
});

test("Submit by Enter on the last question goes back to the first unanswered one instead", async () => {
  const fake = fakeConnection({ snapshot: snapshot() });
  const host = await render(fake, { activityRecords: [twoQuestions()] });

  const second = buttonNamed(host, "Database, question 2");
  await focus(second);
  await press(second);
  expect(questionText(host)).toBe("Which region?");
  expect(pointed()).toBe("East");
  await key({ key: "Enter" });
  expect(questionText(host)).toBe("Which region?");
  await key({ key: "Enter" });

  expect(acted(fake)).toEqual([]);
  expect(questionText(host)).toBe("Which database?");
  expect(pointed()).toBe("Postgres");
  await press(buttonNamed(host, "Database, question 2"));
  expect(choice(host, "East").checked).toBe(true);
});

test("Enter in Type your answer works like a choice once it has text", async () => {
  const fake = fakeConnection({ snapshot: snapshot() });
  const host = await render(fake, { activityRecords: [twoQuestions()] });
  await focus(typedField(host));

  await key({ key: "Enter" });
  expect(questionText(host)).toBe("Which database?");

  await typeOwn(host, "DuckDB");
  await key({ key: "Enter" });
  expect(questionText(host)).toBe("Which region?");

  await focus(typedField(host));
  await typeOwn(host, "Mars");
  await key({ key: "Enter" });
  expect(acted(fake)).toEqual([{ id: QUESTION, answers: [["DuckDB"], ["Mars"]] }]);
});

test("on a multiple-choice question Enter only toggles, and Cmd+Enter sends what is answered from any question", async () => {
  const fake = fakeConnection({ snapshot: snapshot() });
  const host = await render(fake, { activityRecords: [twoQuestions({ multiple: true })] });
  await focus(choice(host, "Postgres"));

  await key({ key: "Enter", metaKey: true });
  expect(acted(fake)).toEqual([]);

  await key({ key: "Enter" });
  expect(choice(host, "Postgres").checked).toBe(true);
  await key({ key: "Enter" });
  expect(choice(host, "Postgres").checked).toBe(false);
  await key({ key: "ArrowDown" });
  await key({ key: "Enter" });
  expect(questionText(host)).toBe("Which database?");
  expect(choice(host, "SQLite").checked).toBe(true);

  await key({ key: "Enter", metaKey: true });
  expect(acted(fake)).toEqual([{ id: QUESTION, answers: [["SQLite"], [""]] }]);
});

test("a typed answer stays in its field after a send that failed", async () => {
  const answered = Promise.withResolvers<object>();
  const fake = fakeConnection({
    snapshot: snapshot(),
    answer: (method) => (method === "activity.act" ? answered.promise : undefined),
  });
  const host = await render(fake, { activityRecords: [question(false)] });
  await typeOwn(host, "DuckDB");
  await press(submitButton(host));

  answered.reject(new Error("The question is gone."));
  await settle();
  expect(host.querySelector('[data-testid="activity-error"]')?.textContent).toBe(
    "The question is gone.",
  );
  expect(typedField(host).value).toBe("DuckDB");
  expect(typedMark(host).checked).toBe(true);
});

test("answering one of several questions turns Dismiss into Submit Answered, and Escape keeps the answer", async () => {
  const fake = fakeConnection({ snapshot: snapshot() });
  const host = await render(fake, {
    activityRecords: [
      {
        ...question(false),
        questions: [
          { question: "Which database?", options: [{ label: "Postgres" }, { label: "SQLite" }] },
          { question: "Which region?", options: [{ label: "East" }, { label: "West" }] },
        ],
      },
    ],
  });

  const leave = [...host.querySelectorAll("button")].find(
    (button) => button.textContent === "Dismiss",
  );

  if (leave === undefined) throw new Error("no Dismiss on the question card");
  expect(leave.getAttribute("aria-keyshortcuts")).toBe("Escape");
  await choose(host, "SQLite");
  expect(leave.textContent).toBe("Submit Answered");
  expect(leave.getAttribute("aria-keyshortcuts")).toBe("Meta+Enter Control+Enter");
  expect(submitButton(host).getAttribute("aria-keyshortcuts")).toBe("Enter");

  await act(async () => {
    host
      .querySelector('[data-testid="activity-card"]')
      ?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
  });
  await settle();
  expect(acted(fake)).toEqual([]);

  await press(leave);
  expect(acted(fake)).toEqual([{ id: QUESTION, answers: [["SQLite"], [""]] }]);
});

test("a question that only takes its actions leaves the composer as it is and answers from the card", async () => {
  const fake = fakeConnection({ snapshot: snapshot() });
  const host = await render(fake, {
    activityRecords: [
      {
        id: QUESTION,
        app: "agent",
        state: "blocked",
        kind: "question",
        msg: "Go ahead with it?",
        chat: CHAT,
        actions: [
          { id: "yes", label: "Yes" },
          { id: "not_yet", label: "Not yet" },
        ],
      },
    ],
  });

  expect(composerField(host).dataset["placeholder"]).toBe("Add a follow-up");
  expect(host.querySelector('input[placeholder="Type your answer"]')).toBeNull();

  await choose(host, "Not yet");
  await press(submitButton(host));

  expect(acted(fake)).toEqual([{ id: QUESTION, action: "not_yet" }]);
});

const agent: ChatsRow = {
  id: "chat_child",
  title: "Audit lint rules",
  parent: CHAT,
  created_at: "2026-12-11T10:00:00Z",
  updated_at: "2026-12-11T10:05:00Z",
  sequence: "2",
  status: "running",
};

function agentLink(card: Element | null): HTMLButtonElement {
  const link = [...(card?.querySelectorAll("button") ?? [])].find(
    (button) => button.textContent === "Open Audit lint rules chat",
  );

  if (link === undefined) throw new Error("no link to the agent");

  return link;
}

test("a subagent's question shows in its parent with who asked, and answering it there answers the subagent", async () => {
  const fake = fakeConnection({ snapshot: snapshot() });
  const opened: unknown[] = [];
  const host = await render(fake, {
    chats: [agent],
    activityRecords: [{ ...question(false), chat: agent.id }],
    onOpenChat: (...args) => opened.push(args),
  });
  const card = host.querySelector('[data-part="ask/question"]');

  expect(card?.textContent).toContain("Which database?");
  expect(card?.textContent).not.toContain("Asked by this chat");

  await press(agentLink(card));
  expect(opened).toEqual([[agent.id, CHAT, agent]]);

  await choose(host, "SQLite");
  await press(submitButton(host));
  expect(acted(fake)).toEqual([{ id: QUESTION, answers: [["SQLite"]] }]);
});

test("a question from a side chat or another chat's subagent stays out of this chat", async () => {
  const fake = fakeConnection({ snapshot: snapshot() });
  const host = await render(fake, {
    chats: [
      { ...agent, id: "chat_side", side: true },
      { ...agent, parent: "chat_other" },
    ],
    activityRecords: [
      { ...question(false), chat: "chat_side" },
      { ...question(false), id: "run_2/question_1", chat: agent.id },
    ],
  });

  expect(host.querySelector('[data-testid="activity-card"]')).toBeNull();
});

test("an approval leaves the keyboard in a message being typed", async () => {
  const fake = fakeConnection({ snapshot: snapshot() });
  const host = await render(fake);
  const activityRecords: ChatScreenProps["activityRecords"] = [
    { id: "run_1/approval_1", app: "agent", state: "blocked", kind: "permission", chat: CHAT },
  ];

  act(() => composerField(host).focus());
  await typeInComposer(host, "Then write the");
  await rerender(host, fake, { activityRecords });

  expect(host.querySelector('[data-part="ask/approval"]')).not.toBeNull();
  expect(document.activeElement).toBe(composerField(host));
});

test("a subagent's approval takes focus in its parent, names who asked, and the arrow keys move between its actions", async () => {
  const fake = fakeConnection({ snapshot: snapshot() });
  const host = await render(fake, {
    chats: [agent],
    activityRecords: [
      {
        id: "run_1/approval_1",
        app: "agent",
        state: "blocked",
        kind: "permission",
        title: "Run this command?",
        msg: "pnpm exec oxlint --fix apps/desktop",
        chat: agent.id,
        actions: [
          { id: "allow", label: "Allow Once" },
          { id: "deny", label: "Deny" },
        ],
      },
    ],
  });
  const card = host.querySelector<HTMLElement>('[data-part="ask/approval"]');
  const arrow = async (key: string): Promise<string | undefined> => {
    await act(async () => {
      document.activeElement?.dispatchEvent(
        new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
      );
    });

    return document.activeElement instanceof HTMLElement
      ? document.activeElement.dataset["actionId"]
      : undefined;
  };

  expect(document.activeElement).toBe(card);
  expect(agentLink(card)).toBeDefined();
  expect(await arrow("ArrowRight")).toBe("allow");
  expect(await arrow("ArrowRight")).toBe("deny");
  expect(await arrow("ArrowRight")).toBe("allow");
  expect(await arrow("ArrowLeft")).toBe("deny");

  await act(async () => {
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
  });
  await settle();
  expect(acted(fake)).toEqual([{ id: "run_1/approval_1", action: "deny" }]);
});
