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
  turnFor,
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

async function choose(host: HTMLElement, label: string): Promise<void> {
  const input = [...host.querySelectorAll<HTMLLabelElement>("label")]
    .find((candidate) => candidate.textContent?.startsWith(label))
    ?.querySelector("input");

  if (input === undefined || input === null) throw new Error(`no choice ${label}`);
  await act(async () => input.click());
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

async function typeAnswer(host: HTMLElement, text: string): Promise<void> {
  await press(buttonNamed(host, "Type Answer"));
  await typeInComposer(host, text);
}

async function escape(host: HTMLElement): Promise<void> {
  await act(async () => {
    composerField(host).dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
  });
  await settle();
}

function sent(fake: Fake): unknown[] {
  return fake.calls
    .filter((call) => call.method === "chats.send")
    .map((call) => call.params["text"]);
}

test("without Type Answer every message is an ordinary one, and the question stays open", async () => {
  const fake = fakeConnection({ snapshot: snapshot() });
  const host = await render(fake);
  await typeInComposer(host, "Then write the");
  await rerender(host, fake, { activityRecords: [question(false)] });

  expect(composerField(host).textContent).toBe("Then write the");
  for (const message of ["Then write the release notes.", "Postgres 17 on the old box"]) {
    await typeInComposer(host, message);
    expect(buttonNamed(host, "Send Message")).toBeDefined();
    await submit(mainComposer(host));
  }

  expect(sent(fake)).toEqual(["Then write the release notes.", "Postgres 17 on the old box"]);
  expect(acted(fake)).toEqual([]);
  expect(host.querySelector('[data-testid="activity-card"]')).not.toBeNull();
  expect(composerField(host).dataset["placeholder"]).toBe(ORDINARY);
});

test("Type Answer makes the composer say it answers, and once the answer is sent it is for messages again", async () => {
  const fake = fakeConnection({ snapshot: snapshot() });
  const host = await render(fake);
  await typeInComposer(host, "Then write the");
  await rerender(host, fake, { activityRecords: [question(false)] });

  await press(buttonNamed(host, "Type Answer"));
  expect(composerField(host).textContent).toBe("");
  expect(composerField(host).dataset["placeholder"]).toBe("Answer in your own words");
  await typeInComposer(host, "  DuckDB  ");
  expect(mainComposer(host).textContent).toContain("Answering the question");
  expect(buttonNamed(host, "Send Answer")).toBeDefined();
  await submit(mainComposer(host));

  expect(acted(fake)).toEqual([{ id: QUESTION, answers: [["DuckDB"]] }]);
  expect(sent(fake)).toEqual([]);
  expect(composerField(host).textContent).toBe("Then write the");
  expect(mainComposer(host).textContent).not.toContain("Answering the question");

  await rerender(host, fake, { activityRecords: [{ ...question(false), id: "run_1/question_2" }] });
  await typeInComposer(host, "Then write the release notes.");
  await submit(mainComposer(host));
  expect(sent(fake)).toEqual(["Then write the release notes."]);
  expect(acted(fake)).toHaveLength(1);
});

test("Escape turns an answer being typed into an ordinary message, after the one set aside", async () => {
  const fake = fakeConnection({ snapshot: snapshot() });
  const host = await render(fake);
  await typeInComposer(host, "Then write the notes.");
  await rerender(host, fake, { activityRecords: [question(false)] });
  await typeAnswer(host, "And bump the version.");
  await escape(host);

  expect(acted(fake)).toEqual([]);
  expect(host.querySelector('[data-testid="activity-card"]')).not.toBeNull();
  expect(composerField(host).textContent).toContain("Then write the notes.");
  expect(composerField(host).textContent).toContain("And bump the version.");
  expect(submitButton(host).getAttribute("aria-disabled") ?? submitButton(host).disabled).not.toBe(
    false,
  );
  await submit(mainComposer(host));
  expect(sent(fake)).toEqual(["Then write the notes.\n\nAnd bump the version."]);
  expect(acted(fake)).toEqual([]);

  await press(buttonNamed(host, "Type Answer"));
  expect(composerField(host).textContent).toBe("");
  await press(buttonNamed(host, "Stop Answering"));
  expect(composerField(host).dataset["placeholder"]).toBe(ORDINARY);
});

test("the composer goes on answering through a questionnaire, one question after the other", async () => {
  const fake = fakeConnection({ snapshot: snapshot() });
  const host = await render(fake, {
    activityRecords: [
      {
        ...question(false),
        questions: [{ question: "Which name?" }, { question: "Which region?" }],
      },
    ],
  });

  await typeInComposer(host, "orders");
  await submit(mainComposer(host));
  expect(mainComposer(host).textContent).toContain("Answering the question");
  await typeInComposer(host, "East");
  await submit(mainComposer(host));

  expect(acted(fake)).toEqual([{ id: QUESTION, answers: [["orders"], ["East"]] }]);
  expect(sent(fake)).toEqual([]);
});

test("while the agent waits for an answer, the composer says a message waits too", async () => {
  const ran = snapshot([], [turnFor("Set up the database.", "a")]);
  const waiting = (on?: "owner" | "subagent"): Fake =>
    fakeConnection({
      snapshot: {
        ...ran,
        runs: ran.runs.map((run) => ({
          ...run,
          status: "running" as const,
          ...(on === undefined ? {} : { waiting: { on } }),
        })),
      },
    });
  const says = async (fake: Fake, record: ReturnType<typeof question>): Promise<boolean> => {
    const host = await render(fake, { chats: [agent], activityRecords: [record] });
    await press(buttonNamed(host, "Stop Answering"));

    return mainComposer(host).textContent.includes(
      "Messages wait while the agent waits for your answer.",
    );
  };
  const asked = question(false);

  expect(await says(waiting("owner"), asked)).toBe(true);
  expect(await says(waiting(), { ...asked, late: true })).toBe(false);
  expect(await says(waiting("subagent"), { ...asked, chat: agent.id })).toBe(true);
  expect(await says(waiting("subagent"), { ...asked, chat: agent.id, late: true })).toBe(false);
  expect(await says(waiting(), { ...asked, chat: agent.id })).toBe(false);
});

test("an answer typed in the composer replaces a single choice, and a choice replaces it", async () => {
  const typedLast = fakeConnection({ snapshot: snapshot() });
  const typedHost = await render(typedLast, { activityRecords: [question(false)] });
  await choose(typedHost, "SQLite");
  await typeAnswer(typedHost, "DuckDB");
  await submit(mainComposer(typedHost));

  const chosenLast = fakeConnection({ snapshot: snapshot() });
  const chosenHost = await render(chosenLast, { activityRecords: [question(false)] });
  await typeInComposer(chosenHost, "DuckDB");
  await choose(chosenHost, "SQLite");
  expect(composerField(chosenHost).textContent).toBe("");
  expect(composerField(chosenHost).dataset["placeholder"]).toBe(ORDINARY);
  await press(submitButton(chosenHost));

  expect(acted(typedLast)).toEqual([{ id: QUESTION, answers: [["DuckDB"]] }]);
  expect(acted(chosenLast)).toEqual([{ id: QUESTION, answers: [["SQLite"]] }]);
});

test("an answer typed in the composer joins the choices of a multiple-choice question", async () => {
  const fake = fakeConnection({ snapshot: snapshot() });
  const host = await render(fake, { activityRecords: [question(true)] });

  await choose(host, "Postgres");
  await typeInComposer(host, "DuckDB");
  await submit(mainComposer(host));

  expect(acted(fake)).toEqual([{ id: QUESTION, answers: [["Postgres", "DuckDB"]] }]);
});

test("the composer keeps the keyboard while an answer is sent, and brings back one that failed", async () => {
  const answered = Promise.withResolvers<object>();
  const fake = fakeConnection({
    snapshot: snapshot(),
    answer: (method) => (method === "activity.act" ? answered.promise : undefined),
  });
  const host = await render(fake, { activityRecords: [question(false)] });
  await typeInComposer(host, "DuckDB");
  act(() => composerField(host).focus());
  await submit(mainComposer(host));

  expect(composerField(host).getAttribute("aria-disabled")).toBe("false");
  expect(document.activeElement).toBe(composerField(host));

  answered.reject(new Error("The question is gone."));
  await settle();
  expect(host.querySelector('[data-testid="activity-error"]')?.textContent).toBe(
    "The question is gone.",
  );
  expect(composerField(host).textContent).toBe("DuckDB");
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
  await choose(host, "SQLite");
  expect(leave.textContent).toBe("Submit Answered");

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
