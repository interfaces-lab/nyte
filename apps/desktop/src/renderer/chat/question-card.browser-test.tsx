import type { ActivityRecord } from "@nyte-ai/sdk/server";
import { useQuestionDock } from "@nyte-ai/sdk/react";
import { applyDisplayMode } from "@nyte-ai/ui/appearance";
import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import type { ReactElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import "../theme/tokens.stylex.ts";
import { QuestionCard } from "./question-card.tsx";

declare global {
  interface Window {
    readonly rendererKey: (payload: string) => void;
    readonly rendererShot?: (payload: string) => void;
  }
}

const LONG =
  "The fix touches the desktop chat view, where the tray now keeps its height while answers stream in, and the server's run queue, which stops dropping a held question when the run restarts. The changelog has one subsection per app. Should the entry go under Desktop, under Server, or in both, and if both, should the two entries say the same thing or each say what its own user notices first?";

const OPTIONS = [
  { label: "Desktop", description: "Under Desktop, since the change is in the chat view" },
  { label: "Server", description: "Under Server, since the fix is in the run queue" },
  { label: "Both", description: "One entry in each section" },
];

const RECORD: ActivityRecord = {
  id: "run_1/question_1",
  app: "agent",
  state: "blocked",
  kind: "question",
  title: "Changelog",
  questions: [
    { question: LONG, options: OPTIONS },
    { question: "Where should the release note go?", options: OPTIONS },
    { question: "Who reviews it?", options: OPTIONS },
  ],
};

function Asked(): ReactElement | null {
  const dock = useQuestionDock([RECORD], () => new Promise(() => {}));

  return dock === undefined ? null : <QuestionCard dock={dock} />;
}

/** Measures the question tray in Electron: the progress bar, a long question's fade and Show More, and the keyboard pointer. */
export async function run(): Promise<string> {
  applyDisplayMode("light");
  const host = document.body.appendChild(document.createElement("div"));
  host.style.width = "688px";
  host.style.padding = "24px";
  const root = createRoot(host);

  try {
    flushSync(() =>
      root.render(
        <TooltipProvider>
          <Asked />
        </TooltipProvider>,
      ),
    );
    await painted();
    await takeShot("question-long");
    const steps = measureSteps();
    const long = measureQuestion();

    clickButton("Show More");
    await painted();
    await takeShot("question-expanded");
    const expanded = measureQuestion();

    clickButton("Changelog, question 2");
    await painted();
    const short = measureQuestion();
    const pointer = await walkPointer();
    await takeShot("question-pointer");

    return JSON.stringify({ steps, long, expanded, short, pointer });
  } finally {
    root.unmount();
    host.remove();
  }
}

function measureSteps() {
  const buttons = [...document.querySelectorAll('[data-slot="questionnaire-steps"] button')];
  const bars = buttons.map((button) => element(button.firstElementChild));

  return {
    hit: buttons.map((button) => size(button)),
    bars: bars.map((bar) => size(bar)),
    gaps: bars.slice(1).map((bar, index) => gap(element(bars[index]), bar)),
    current: buttons.map((button) => button.getAttribute("aria-current")),
    distinct: new Set(bars.map((bar) => getComputedStyle(bar).backgroundColor)).size,
  };
}

function measureQuestion() {
  const text = element(document.querySelector('[data-slot="question-text"]'));
  const clip = element(text.firstElementChild);
  const title = element(clip.querySelector("h2"));
  const line = Number.parseFloat(getComputedStyle(title).lineHeight);
  const toggle = [...text.querySelectorAll("button")][0];
  const box = clip.getBoundingClientRect();
  const blur = text.querySelector('span[aria-hidden="true"]');

  return {
    lines: Math.round(box.height / line),
    faded: getComputedStyle(clip).maskImage !== "none",
    blurred: blur === null ? "none" : getComputedStyle(blur).backdropFilter,
    toggle:
      toggle === undefined
        ? null
        : {
            label: toggle.textContent,
            line: Math.floor((center(toggle) - box.top) / line) + 1,
            aligned: Math.abs(textLeft(toggle) - textLeft(title)) <= 1,
          },
  };
}

async function walkPointer() {
  const inputs = (): HTMLInputElement[] => [
    ...document.querySelectorAll<HTMLInputElement>(
      '[data-slot="questionnaire-choice-input"], [data-slot="questionnaire-typed-input"]',
    ),
  ];
  const row = (input: Element): HTMLElement =>
    element(
      input.closest('[data-slot="questionnaire-choice"], [data-slot="questionnaire-typed-choice"]'),
    );
  const [first, second] = inputs();

  if (first === undefined || second === undefined) throw new Error("Missing choices");
  const resting = getComputedStyle(row(second)).backgroundColor;

  first.focus();
  await press("ArrowDown", 40);
  const pointed = {
    focused: document.activeElement === second,
    filled: getComputedStyle(row(second)).backgroundColor !== resting,
    picked: second.checked,
  };

  await press("ArrowUp", 38);
  await press("ArrowUp", 38);
  const typed = inputs().at(-1);
  const reachedTyped = document.activeElement === typed;
  await press("x", 88, "x");
  const typedRow = typed === undefined ? null : row(typed);

  return {
    pointed,
    reachedTyped,
    typed: typed?.value,
    typedPicked: typedRow?.querySelector<HTMLInputElement>('input[type="radio"]')?.checked,
    typedFilled: typedRow !== null && getComputedStyle(typedRow).backgroundColor !== resting,
  };
}

function element(node: Element | null | undefined): HTMLElement {
  if (!(node instanceof HTMLElement)) throw new Error("Missing element");

  return node;
}

function size(node: Element): readonly [number, number] {
  const box = node.getBoundingClientRect();

  return [box.width, box.height];
}

function gap(before: Element, after: Element): number {
  return after.getBoundingClientRect().left - before.getBoundingClientRect().right;
}

function center(node: Element): number {
  const box = node.getBoundingClientRect();

  return box.top + box.height / 2;
}

function textLeft(node: Element): number {
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  const first = walker.nextNode();
  const range = document.createRange();

  if (first === null) throw new Error("No text");
  range.setStart(first, 0);
  range.setEnd(first, 1);

  return range.getBoundingClientRect().left;
}

function clickButton(name: string): void {
  const button = [...document.querySelectorAll("button")].find(
    (candidate) => candidate.textContent === name || candidate.getAttribute("aria-label") === name,
  );

  if (button === undefined) throw new Error(`Missing button ${name}`);
  flushSync(() => button.click());
}

function press(key: string, keyCode: number, text?: string): Promise<void> {
  return new Promise<void>((resolve) => {
    document.addEventListener("renderer-key-pressed", () => resolve(), { once: true });
    window.rendererKey(JSON.stringify({ key, code: key, keyCode, text }));
  }).then(painted);
}

function painted(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => setTimeout(resolve, 0));
  });
}

async function takeShot(name: string): Promise<void> {
  if (window.rendererShot === undefined) return;
  const taken = new Promise<void>((resolve) => {
    document.addEventListener("renderer-shot-taken", () => resolve(), { once: true });
  });

  window.rendererShot(name);
  await taken;
}
