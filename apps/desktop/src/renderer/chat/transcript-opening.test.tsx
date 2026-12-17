// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { ChatsRunView, ChatsStep, ChatsTurn } from "@nyte-ai/sdk/server";
import { MotionGlobalConfig } from "motion/react";
import { act } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ChatTranscript } from "./transcript.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const AT = "2026-12-11T16:58:00.000Z";

const turn: ChatsTurn = {
  id: "turn_1",
  run: "run_1",
  created_at: AT,
  sequence: "1",
  text: "Run the full suite.",
  work: { steps: 2, calls: 1 },
  steps: [],
  answer: { id: "reply_1", created_at: AT, text: "Everything passes." },
};

const runs: readonly ChatsRunView[] = [
  { id: "run_1", status: "completed", created_at: AT, ended_at: AT },
];

const check: ChatsStep = {
  key: "call:1",
  entry: "entry_1",
  created_at: AT,
  kind: "tool",
  name: "shell",
  label: "$ pnpm check",
  tool: { kind: "shell", title: "Shell" },
  input: { command: "pnpm check" },
  result: "result_1",
  outcome: "ok",
};

const mounted: (() => void)[] = [];

function shown(transcript: ReactElement): HTMLElement {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);

  act(() => root.render(transcript));
  mounted.push(() => act(() => root.unmount()));

  return host;
}

function button(host: HTMLElement, label: string): HTMLButtonElement | undefined {
  return [...host.querySelectorAll("button")].find((each) => each.textContent === label);
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  MotionGlobalConfig.skipAnimations = true;
  MotionGlobalConfig.useManualTiming = true;
});

afterEach(() => {
  for (const unmount of mounted.splice(0)) unmount();
});

test("a chat that is opening shows the skeleton, and one that couldn't load offers to try again", () => {
  const opening = shown(<ChatTranscript turns={[]} runs={[]} work={new Map()} loading />);

  expect(opening.querySelector('[role="status"][aria-label="Loading chat"]')).not.toBeNull();
  expect(opening.textContent).not.toContain("No messages yet.");

  const retry = vi.fn<() => void>();
  const failed = shown(
    <ChatTranscript
      turns={[]}
      runs={[]}
      work={new Map()}
      error="connect ECONNREFUSED 127.0.0.1:4317"
      onRetry={retry}
    />,
  );

  expect(failed.querySelector('[role="alert"]')?.textContent).toBe(
    "Couldn’t load this chat. Try Again",
  );
  expect(failed.querySelector('[aria-label="Loading chat"]')).toBeNull();

  act(() => button(failed, "Try Again")?.click());

  expect(retry).toHaveBeenCalledOnce();
});

test("a turn holds a row for its steps until they are read, and only when it has any", () => {
  const waiting = shown(
    <ChatTranscript
      turns={[turn, { ...turn, id: "turn_2", work: { steps: 1 } }]}
      runs={runs}
      work={new Map([["turn_1", { status: "loading" }]])}
    />,
  );
  const held = waiting.querySelector('[data-row-key="steps:turn_1"]');

  expect(held).not.toBeNull();
  expect(held?.nextElementSibling?.getAttribute("data-row-key")).toBe("response:reply_1");
  expect(waiting.querySelector('[data-row-key="steps:turn_2"]')).toBeNull();

  const read = shown(
    <ChatTranscript
      turns={[turn]}
      runs={runs}
      work={new Map([["turn_1", { status: "ready", data: { steps: [check] } }]])}
    />,
  );

  expect(read.querySelector('[data-row-key="steps:turn_1"]')).toBeNull();
  expect(read.textContent).toContain("pnpm check");
});

test("a turn with older steps left offers them under its prompt, and reads them when asked", async () => {
  const load = vi.fn<(turn: string) => Promise<void>>(() => Promise.resolve());
  const host = shown(
    <ChatTranscript
      turns={[turn]}
      runs={runs}
      work={new Map([["turn_1", { status: "ready", data: { steps: [check], earlier: "call:1" } }]])}
      loadEarlierSteps={load}
    />,
  );
  const marker = host.querySelector('[data-row-key="earlier:turn_1"]');

  expect(marker?.previousElementSibling?.getAttribute("data-row-key")).toBe("prompt:turn_1");
  expect(marker?.textContent).toBe("Show Earlier Steps");

  await act(async () => button(host, "Show Earlier Steps")?.click());

  expect(load).toHaveBeenCalledExactlyOnceWith("turn_1");
});
