// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { ChatsEntry, ChatsStep, ChatsTurn, IdEntry } from "@nyte-ai/sdk/server";
import { MotionGlobalConfig } from "motion/react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import { referenceText } from "../shared/message-references.ts";
import { fakeConnection, mounted, render, settle, snapshot } from "../screens/chat-screen-kit.tsx";
import { ChatTranscript } from "./transcript.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const AT = "2026-12-11T16:58:00.000Z";

const THOUGHT = `**Following pinned chats**\n\n${"The pager replaces the list. ".repeat(90)}\n\n**Checking pinned chat order**\n\nNewer copies win.`;

const REPLY = `${"Pinned chats stay put now. ".repeat(700)}The last word is ArrowDown.`;

const SUMMARY = `${"The owner is fixing pinned chats. ".repeat(80)}Open: the iOS pager.`;

function entry(id: IdEntry, parts: ChatsEntry["message"]["parts"]): ChatsEntry {
  return {
    id,
    run: "run_1",
    number: 1,
    created_at: AT,
    message: { role: "assistant", parts },
  };
}

const ENTRIES = new Map<IdEntry, ChatsEntry>([
  ["entry_1", entry("entry_1", [{ type: "thinking", text: THOUGHT }])],
  ["reply_1", entry("reply_1", [{ type: "text", text: REPLY }])],
  ["entry_summary", entry("entry_summary", [{ type: "text", text: SUMMARY }])],
]);

function step(key: string, entryId: IdEntry, kind: ChatsStep["kind"], whole: string): ChatsStep {
  return {
    key,
    entry: entryId,
    created_at: AT,
    kind,
    text: whole.slice(0, 2048),
    clipped: whole.length,
  };
}

test("a reply, a thought and a summary the server cut short are read whole, and Copy copies the whole reply", async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  MotionGlobalConfig.skipAnimations = true;
  MotionGlobalConfig.useManualTiming = true;
  const copied = vi.fn<(text: string) => Promise<void>>(() => Promise.resolve());
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText: copied },
    configurable: true,
  });

  const turns: ChatsTurn[] = [
    {
      id: "turn_1",
      run: "run_1",
      created_at: AT,
      sequence: "1",
      text: "Why do pinned chats vanish?",
      work: { steps: 2 },
      steps: [],
      answer: {
        id: "reply_1",
        created_at: AT,
        text: REPLY.slice(0, 16_384),
        clipped: REPLY.length,
      },
    },
    {
      id: "entry_summary",
      run: "run_2",
      created_at: AT,
      sequence: "4",
      work: { compacted: true },
      steps: [],
    },
  ];
  const read = vi.fn<(id: IdEntry) => Promise<ChatsEntry>>((id) => {
    const found = ENTRIES.get(id);

    return found === undefined ? Promise.reject(new Error("gone")) : Promise.resolve(found);
  });

  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);

  await act(async () => {
    root.render(
      <ChatTranscript
        turns={turns}
        runs={[
          { id: "run_1", status: "completed", created_at: AT, ended_at: AT },
          { id: "run_2", status: "completed", created_at: AT, ended_at: AT },
        ]}
        work={
          new Map([
            [
              "turn_1",
              {
                status: "ready",
                data: {
                  steps: [
                    step("entry_1:0", "entry_1", "thinking", THOUGHT),
                    step("reply_1:0", "reply_1", "text", REPLY),
                  ],
                },
              },
            ],
            [
              "entry_summary",
              {
                status: "ready",
                data: { steps: [step("entry_summary", "entry_summary", "compaction", SUMMARY)] },
              },
            ],
          ])
        }
        scope={{ chatId: "chat_1", readEntry: read }}
      />,
    );
  });

  expect(read.mock.calls.map(([id]) => id).toSorted()).toEqual([
    "entry_1",
    "entry_summary",
    "reply_1",
  ]);
  expect(host.textContent).toContain("Checking pinned chat order");
  expect(host.textContent).not.toContain("Following pinned chats");
  expect(host.textContent).toContain("The last word is ArrowDown.");

  await act(async () => {
    host.querySelector<HTMLButtonElement>('button[aria-label="Copy reply"]')?.click();
  });

  expect(copied).toHaveBeenCalledExactlyOnceWith(REPLY);

  const summarized = [...host.querySelectorAll("button")].find(
    (button) => button.textContent === "Chat context summarized",
  );

  await act(async () => {
    summarized?.click();
  });

  expect(host.textContent).toContain("Open: the iOS pager.");

  act(() => root.unmount());
});

test("editing a message the server cut short sends its parts apart by a blank line, as the server joins them", async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const cut: ChatsTurn = {
    id: "turn_cut",
    run: "run_1",
    created_at: AT,
    sequence: "1",
    text: "Fix the",
    clipped: 40,
    work: {},
    steps: [],
  };
  const parts = ["Fix the pager.", "Skip pinned chats."].map((text) => ({
    type: "text" as const,
    text,
  }));
  const fake = fakeConnection({
    snapshot: snapshot([], [cut]),
    answer: (method) =>
      method === "entries.read" ? { entry: entry("turn_cut", parts) } : undefined,
  });
  const host = await render(fake);

  act(() => host.querySelector<HTMLElement>('button[aria-keyshortcuts="F2"]')?.click());
  await settle();
  act(() => {
    host
      .querySelector("[data-sticky-user-message] form")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  await settle();

  expect(fake.calls.find((call) => call.method === "chats.edit")?.params).toMatchObject({
    text: "Fix the pager.\n\nSkip pinned chats.",
  });
  for (const unmount of mounted.splice(0)) unmount();
});

test("a message the server cut inside an excerpt ends there, and Show More reads the rest", async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("matchMedia", () => Object.assign(new EventTarget(), { matches: true }));
  const text = `Look at ${referenceText({
    kind: "excerpt",
    source: { kind: "terminal", command: "pnpm build" },
    text: "the build failed",
  })}`;
  const cut: ChatsTurn = {
    id: "turn_cut",
    run: "run_1",
    created_at: AT,
    sequence: "1",
    text: text.slice(0, -12),
    clipped: text.length,
    work: {},
    steps: [],
  };
  const host = await render(
    fakeConnection({
      snapshot: snapshot([], [cut]),
      answer: (method) =>
        method === "entries.read"
          ? { entry: entry("turn_cut", [{ type: "text", text }]) }
          : undefined,
    }),
  );
  const message = host.querySelector("[data-composer-readonly]");

  expect(message?.textContent).toBe("Look at …");

  act(() =>
    [...host.querySelectorAll("button")]
      .find((button) => button.textContent === "Show More")
      ?.click(),
  );
  await settle();

  expect(message?.textContent).toBe("Look at pnpm build");
  for (const unmount of mounted.splice(0)) unmount();
  vi.unstubAllGlobals();
});

test("a reply that couldn't be read whole says so, and Try Again reads the rest", async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const whole = `${"Pinned chats stay. ".repeat(40)}The very end.`;
  let away = true;
  const turn: ChatsTurn = {
    id: "turn_far",
    run: "run_1",
    created_at: AT,
    sequence: "1",
    text: "Why?",
    work: {},
    steps: [],
    answer: { id: "reply_far", created_at: AT, text: whole.slice(0, 40), clipped: whole.length },
  };
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <ChatTranscript
        turns={[turn]}
        runs={[{ id: "run_1", status: "completed", created_at: AT, ended_at: AT }]}
        work={new Map([["turn_far", { status: "ready", data: { steps: [] } }]])}
        scope={{
          chatId: "chat_1",
          readEntry: () =>
            away
              ? Promise.reject(new Error("away"))
              : Promise.resolve(entry("reply_far", [{ type: "text", text: whole }])),
        }}
      />,
    ),
  );

  expect(host.textContent).toContain("Couldn't load the rest.");
  away = false;
  const again = [...host.querySelectorAll("button")].find(
    (button) => button.textContent === "Try Again",
  );
  await act(async () => again?.click());

  expect(host.textContent).toContain("The very end.");
  expect(host.textContent).not.toContain("Couldn't load the rest.");
  act(() => root.unmount());
});
