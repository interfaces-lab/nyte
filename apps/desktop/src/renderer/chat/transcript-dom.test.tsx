// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { ChatsRow, ChatsRunView, ChatsTurn, StoreItem } from "@nyte-ai/sdk/server";
import { act } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { SubagentsContext } from "./tools/subagent-call.tsx";
import type { Subagents } from "./tools/subagent-call.tsx";
import { ChatTranscript } from "./transcript.tsx";
import type { TranscriptScope } from "./transcript-context.ts";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const AT = "2026-12-11T16:58:00.000Z";

const scope: TranscriptScope = {
  chatId: "chat_parent",
  readEntry: () => Promise.reject(new Error("unread")),
};

const mounted: (() => void)[] = [];

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  for (const unmount of mounted.splice(0)) unmount();
  document.body.innerHTML = "";
});

function mount(element: ReactElement): {
  readonly host: HTMLElement;
  readonly show: (next: ReactElement) => void;
} {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const show = (next: ReactElement): void => act(() => root.render(next));
  show(element);
  mounted.push(() => {
    act(() => root.unmount());
    host.remove();
  });

  return { host, show };
}

test("a report's agent name opens the agent beside this chat", () => {
  const agent: ChatsRow = {
    id: "chat_child",
    title: "Audit the pager",
    parent: "chat_parent",
    created_at: AT,
    updated_at: AT,
    sequence: "1",
  };
  const open = vi.fn<Subagents["open"]>();
  const subagents: Subagents = {
    live: [agent],
    blocked: new Set(),
    list: () => Promise.resolve([agent]),
    open,
  };
  const turns: readonly ChatsTurn[] = [
    {
      id: "turn_report",
      run: "run_1",
      created_at: AT,
      sequence: "1",
      from: "chat_child",
      end: "completed",
      text: "All clear.",
      work: {},
    },
  ];
  const runs: readonly ChatsRunView[] = [{ id: "run_1", status: "completed", created_at: AT }];

  const { host } = mount(
    <SubagentsContext value={subagents}>
      <ChatTranscript turns={turns} runs={runs} work={new Map()} scope={scope} />
    </SubagentsContext>,
  );
  const name = host.querySelector<HTMLElement>('[data-row-key="prompt:turn_report"] button');

  expect(name?.textContent).toBe("Audit the pager");
  act(() => name?.click());
  expect(open).toHaveBeenCalledWith("chat_child", "chat_parent", agent);
});

test("a steer that lands stays the same row: it joins the running turn and only then sticks", () => {
  const runs: readonly ChatsRunView[] = [{ id: "run_1", status: "running", created_at: AT }];
  const first: ChatsTurn = {
    id: "turn_1",
    run: "run_1",
    created_at: AT,
    sequence: "1",
    text: "Fix the pager.",
    work: {},
  };
  const steer: StoreItem = { id: "entry_steer", delivery: "steer", text: "Skip pinned chats." };
  const landed: ChatsTurn = {
    id: "entry_steer",
    run: "run_1",
    created_at: AT,
    sequence: "2",
    text: "Skip pinned chats.",
    work: {},
  };

  const { host, show } = mount(
    <ChatTranscript turns={[first]} runs={runs} work={new Map()} steered={[steer]} scope={scope} />,
  );
  const row = (): HTMLElement | null =>
    host.querySelector<HTMLElement>('[data-row-key="prompt:entry_steer"]');
  const waiting = row();

  expect(waiting?.textContent).toBe("Skip pinned chats.");
  expect(waiting?.hasAttribute("data-sticky-prompt")).toBe(false);
  expect(waiting?.closest("[data-turn-id]")).toBeNull();

  show(<ChatTranscript turns={[first, landed]} runs={runs} work={new Map()} scope={scope} />);

  expect(row()).toBe(waiting);
  expect(row()?.firstElementChild?.getAttribute("title")).toBeNull();
  expect(waiting?.hasAttribute("data-sticky-prompt")).toBe(true);
  expect(waiting?.closest("[data-turn-id]")?.getAttribute("data-turn-id")).toBe("entry_steer");
  expect(host.querySelectorAll("[data-sticky-prompt]")).toHaveLength(2);
});
