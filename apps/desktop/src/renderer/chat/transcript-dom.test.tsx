// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { ChatsRow, ChatsRunView, ChatsTurn } from "@nyte-ai/sdk/server";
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
