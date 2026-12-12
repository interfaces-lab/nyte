// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { ActivityRecord, Params } from "@nyte-ai/sdk/server";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { QuestionCard } from "./question-card.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const mounted: (() => void)[] = [];

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  for (const unmount of mounted.splice(0)) unmount();
  document.body.innerHTML = "";
});

function question(multiple: boolean): ActivityRecord {
  return {
    id: "run_1/question_1",
    app: "agent",
    state: "blocked",
    kind: "question",
    title: "Database",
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

function render(record: ActivityRecord): {
  readonly host: HTMLElement;
  readonly sent: Params<"activity.act">[];
} {
  const sent: Params<"activity.act">[] = [];
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  act(() =>
    root.render(
      <QuestionCard
        record={record}
        onAct={async (params) => {
          sent.push(params);
        }}
      />,
    ),
  );
  mounted.push(() => {
    act(() => root.unmount());
    host.remove();
  });
  return { host, sent };
}

function ownAnswer(host: HTMLElement): HTMLInputElement {
  const input = host.querySelector<HTMLInputElement>('input[aria-label="Type your own answer"]');
  if (input === null) throw new Error("no free-text answer field");
  return input;
}

function type(input: HTMLInputElement, value: string): void {
  act(() => {
    // oxlint-disable-next-line no-restricted-globals -- React tracks an input's value on the element; only the prototype setter types the way a person does
    Reflect.set(HTMLInputElement.prototype, "value", value, input);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function choose(host: HTMLElement, label: string): void {
  const choice = [...host.querySelectorAll<HTMLLabelElement>("label")].find((candidate) =>
    candidate.textContent?.startsWith(label),
  );
  const input = choice?.querySelector<HTMLInputElement>("input");
  if (input === undefined || input === null) throw new Error(`no choice ${label}`);
  act(() => input.click());
}

async function submit(host: HTMLElement): Promise<void> {
  const button = host.querySelector<HTMLButtonElement>('[data-testid="activity-submit"]');
  await act(async () => button?.click());
}

describe("QuestionCard free text", () => {
  it("offers its own answer beside the options and sends it as the question's answer", async () => {
    const { host, sent } = render(question(false));

    type(ownAnswer(host), "  Postgres 17 on the old box  ");
    await submit(host);

    expect(sent).toEqual([{ id: "run_1/question_1", answers: [["Postgres 17 on the old box"]] }]);
  });

  it("lets a typed answer replace a single choice, and a choice replace the typed answer", async () => {
    const typedLast = render(question(false));
    choose(typedLast.host, "SQLite");
    type(ownAnswer(typedLast.host), "DuckDB");
    await submit(typedLast.host);

    const chosenLast = render(question(false));
    type(ownAnswer(chosenLast.host), "DuckDB");
    choose(chosenLast.host, "SQLite");
    await submit(chosenLast.host);

    expect(typedLast.sent).toEqual([{ id: "run_1/question_1", answers: [["DuckDB"]] }]);
    expect(chosenLast.sent).toEqual([{ id: "run_1/question_1", answers: [["SQLite"]] }]);
    expect(ownAnswer(chosenLast.host).value).toBe("");
  });

  it("adds the typed answer to the choices of a multiple-choice question", async () => {
    const { host, sent } = render(question(true));

    choose(host, "Postgres");
    type(ownAnswer(host), "DuckDB");
    await submit(host);

    expect(sent).toEqual([{ id: "run_1/question_1", answers: [["Postgres", "DuckDB"]] }]);
  });
});
