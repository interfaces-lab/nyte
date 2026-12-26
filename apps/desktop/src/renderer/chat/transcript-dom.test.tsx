// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type {
  ChatsLive,
  ChatsRow,
  ChatsRunView,
  ChatsStep,
  ChatsTurn,
  ChatsWorkChange,
  IdEntry,
  StoreItem,
} from "@nyte-ai/sdk/server";
import type { FeedState } from "@nyte-ai/sdk/react";
import { props } from "@stylexjs/stylex";
import { act } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { liveTurnStyles } from "./live-turn.tsx";
import { activityStyles } from "./shimmer.stylex.ts";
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
  vi.restoreAllMocks();
  vi.useRealTimers();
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
    family: { rows: [agent], listed: true },
    blocked: new Set(),
    workflows: [],
    models: undefined,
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
      steps: [],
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

test("a message an agent sent names the model that sent it", () => {
  const steer: StoreItem = {
    id: "entry_steer",
    delivery: "steer",
    text: "Skip pinned chats.",
    sent_by: { chat: "chat_parent", model: { provider: "openai", id: "gpt-6" } },
  };
  const { host } = mount(
    <ChatTranscript turns={[]} runs={[]} work={new Map()} steered={[steer]} scope={scope} />,
  );

  expect(host.querySelector('[data-row-key="prompt:entry_steer"]')?.textContent).toContain(
    "Sent by gpt-6",
  );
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
    steps: [],
  };
  const steer: StoreItem = { id: "entry_steer", delivery: "steer", text: "Skip pinned chats." };
  const landed: ChatsTurn = {
    id: "entry_steer",
    run: "run_1",
    created_at: AT,
    sequence: "2",
    text: "Skip pinned chats.",
    work: {},
    steps: [],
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

function ready(
  turn: IdEntry,
  steps: readonly ChatsStep[],
): ReadonlyMap<IdEntry, FeedState<ChatsWorkChange>> {
  return new Map([[turn, { status: "ready", data: { steps: [...steps] } }]]);
}

function read(key: string, path: string, entry: string): ChatsStep {
  return {
    key,
    entry,
    created_at: AT,
    kind: "tool",
    name: "read",
    label: `read ${path}`,
    tool: { kind: "read", title: "Read" },
    input: { path },
    result: `result_${key}`,
    outcome: "ok",
  };
}

const asked: ChatsTurn = {
  id: "turn_1",
  run: "run_1",
  created_at: AT,
  sequence: "1",
  text: "Fix the pager.",
  work: {},
  steps: [],
};

test("the reply that streamed is the node that holds the answer once the turn ends", () => {
  const live: ChatsLive = { run: "run_1", items: [{ id: "text_x", kind: "text", text: "Fixed" }] };
  const { host, show } = mount(
    <ChatTranscript
      turns={[asked]}
      runs={[{ id: "run_1", status: "running", created_at: AT }]}
      work={ready("turn_1", [])}
      live={live}
      scope={scope}
    />,
  );
  const reply = host.querySelector('[data-testid="turn-answer"]');

  expect(reply?.textContent).toContain("Fixed");
  expect(reply?.querySelector('[aria-label="Copy reply"]')).toBeNull();

  show(
    <ChatTranscript
      turns={[
        { ...asked, answer: { id: "entry_a", created_at: AT, sequence: "2", text: "Fixed it." } },
      ]}
      runs={[{ id: "run_1", status: "completed", created_at: AT, ended_at: AT }]}
      work={ready("turn_1", [
        { key: "entry_a:0", entry: "entry_a", created_at: AT, kind: "text", text: "Fixed it." },
      ])}
      scope={scope}
    />,
  );

  expect(host.querySelectorAll('[data-testid="turn-answer"]')).toHaveLength(1);
  expect(host.querySelector('[data-testid="turn-answer"]')).toBe(reply);
  expect(reply?.textContent).toContain("Fixed it.");
  expect(reply?.querySelector('[aria-label="Copy reply"]')).not.toBeNull();
});

test("the live row speaks up when a reply goes quiet, hides as text streams again, and says when it runs long", () => {
  vi.useFakeTimers();
  vi.spyOn(Element.prototype, "animate").mockImplementation(() => new Animation());
  const streamed = (text: string): ReactElement => (
    <ChatTranscript
      turns={[asked]}
      runs={[{ id: "run_1", status: "running", created_at: AT }]}
      work={ready("turn_1", [])}
      live={{ run: "run_1", items: [{ id: "text_x", kind: "text", text }] }}
      scope={scope}
    />
  );
  const { host, show } = mount(streamed("Now the"));
  const hidden = props(liveTurnStyles.waiting).className ?? "";
  const row = (): string | undefined => {
    const line = host.querySelector('[data-row-key="live"] [aria-busy] > span');

    return line?.classList.contains(hidden) === true ? undefined : (line?.textContent ?? "");
  };
  const wait = (ms: number): void => act(() => void vi.advanceTimersByTime(ms));

  wait(900);
  expect(row()).toBe(undefined);
  show(streamed("Now the edit"));
  wait(900);
  expect(row()).toBe(undefined);
  wait(100);
  expect(row()).toContain("Planning next moves");
  show(streamed("Now the edit:"));
  expect(row()).toBe(undefined);
  wait(15_000);
  expect(row()).toContain("Taking longer than expected…");
});

test("while the server is away the live row stands as it was, without its shimmer", () => {
  vi.useFakeTimers();
  vi.spyOn(Element.prototype, "animate").mockImplementation(() => new Animation());
  const planning = (away: boolean): ReactElement => (
    <ChatTranscript
      turns={[asked]}
      runs={[{ id: "run_1", status: "running", created_at: AT }]}
      work={ready("turn_1", [])}
      live={{ run: "run_1", items: [] }}
      scope={{ ...scope, away }}
    />
  );
  const { host, show } = mount(planning(false));
  const shimmer = (props(activityStyles.shimmer).className ?? "").split(" ");
  const line = (): Element | null => host.querySelector('[data-row-key="live"] [aria-busy] > span');
  const shimmers = (): boolean => shimmer.every((name) => line()?.classList.contains(name));

  act(() => void vi.advanceTimersByTime(1000));
  expect(line()?.textContent).toContain("Planning next moves");
  expect(shimmers()).toBe(true);

  show(planning(true));
  act(() => void vi.advanceTimersByTime(20_000));
  expect(line()?.textContent).toContain("Planning next moves");
  expect(shimmers()).toBe(false);
});

test("a live group opened while it thinks is the same group, still open, once the thought is saved", () => {
  const running: readonly ChatsRunView[] = [{ id: "run_1", status: "running", created_at: AT }];
  const thinking: ChatsLive = {
    run: "run_1",
    items: [{ id: "thinking_x", kind: "thinking", text: "The pager drops pinned rows." }],
  };
  const { host, show } = mount(
    <ChatTranscript
      turns={[asked]}
      runs={running}
      work={ready("turn_1", [])}
      live={thinking}
      scope={scope}
    />,
  );
  const group = host.querySelector('[data-row-key^="step:"]');
  const toggle = group?.querySelector<HTMLElement>("button[aria-expanded]");

  act(() => toggle?.click());
  expect(toggle?.getAttribute("aria-expanded")).toBe("true");

  show(
    <ChatTranscript
      turns={[asked]}
      runs={running}
      work={ready("turn_1", [
        {
          key: "entry_2:0",
          entry: "entry_2",
          created_at: AT,
          kind: "thinking",
          text: "The pager drops pinned rows.",
        },
        { ...read("call:1", "src/pager.ts", "entry_2"), result: undefined, outcome: undefined },
      ])}
      scope={scope}
    />,
  );

  expect(host.querySelector('[data-row-key^="step:"]')).toBe(group);
  expect(group?.querySelector("button[aria-expanded]")).toBe(toggle);
  expect(toggle?.getAttribute("aria-expanded")).toBe("true");
});

test("a finished thought's title heads its group and isn't repeated in its text", () => {
  const { host } = mount(
    <ChatTranscript
      turns={[asked]}
      runs={[{ id: "run_1", status: "completed", created_at: AT, ended_at: AT }]}
      work={ready("turn_1", [
        {
          key: "entry_2:0",
          entry: "entry_2",
          created_at: AT,
          kind: "thinking",
          text: "**Reading the pager**\n\nIt drops pinned rows.",
        },
      ])}
      scope={{ ...scope, chatId: "chat_titled" }}
    />,
  );
  const group = host.querySelector('[data-row-key^="step:"]');

  act(() => group?.querySelector<HTMLElement>("button[aria-expanded]")?.click());
  expect(group?.textContent).toContain("It drops pinned rows.");
  expect(group?.textContent.split("Reading the pager")).toHaveLength(2);
});

test("a group opened in an earlier session is open when its chat is read again", () => {
  localStorage.setItem(
    "nyte.desktop.step-groups.v1:chat_reopened",
    JSON.stringify([["call:1", true]]),
  );
  const { host } = mount(
    <ChatTranscript
      turns={[asked]}
      runs={[{ id: "run_1", status: "completed", created_at: AT, ended_at: AT }]}
      work={ready("turn_1", [
        read("call:1", "src/pager.ts", "entry_2"),
        read("call:2", "src/pages.ts", "entry_2"),
      ])}
      scope={{ ...scope, chatId: "chat_reopened" }}
    />,
  );
  const toggle = host.querySelector<HTMLElement>('[data-row-key="step:call:1"] button');

  expect(toggle?.getAttribute("aria-expanded")).toBe("true");
  act(() => toggle?.click());
  expect(localStorage.getItem("nyte.desktop.step-groups.v1:chat_reopened")).toBe(
    JSON.stringify([["call:1", false]]),
  );
});

test("the end of a reply is told to a screen reader, and opening a finished chat isn't", () => {
  const turn: ChatsTurn = {
    id: "turn_1",
    run: "run_1",
    created_at: AT,
    sequence: "1",
    text: "Fix it.",
    work: {},
    steps: [],
  };
  const at = (status: ChatsRunView["status"]): ReactElement => (
    <ChatTranscript
      turns={[turn]}
      runs={[{ id: "run_1", status, created_at: AT }]}
      work={new Map()}
      scope={scope}
    />
  );
  const said = (host: HTMLElement): string =>
    [...host.querySelectorAll('[role="status"]')].map((part) => part.textContent).join(" ");

  const opened = mount(at("completed"));
  expect(said(opened.host)).not.toContain("Reply finished");

  const { host, show } = mount(at("running"));
  show(at("completed"));
  expect(said(host)).toContain("Reply finished");
});

async function frame(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => {
      requestAnimationFrame(resolve);
    });
  });
}

test("the page before the one that just loaded is asked for next, not the same one again", async () => {
  const turn: ChatsTurn = {
    id: "turn_1",
    run: "run_1",
    created_at: AT,
    sequence: "1",
    text: "Fix it.",
    work: {},
    steps: [],
  };
  const older = { ...turn, id: "turn_0", run: "run_0" };
  const third = vi.fn(() => new Promise<number>(() => undefined));
  const loaded = Promise.withResolvers<number>();
  const second = vi.fn(() => loaded.promise);
  const at = (
    turns: readonly ChatsTurn[],
    loadEarlier: (() => Promise<number>) | undefined,
  ): ReactElement => (
    <ChatTranscript
      turns={turns}
      runs={[]}
      work={new Map()}
      scope={scope}
      loadEarlier={loadEarlier}
    />
  );
  const { host, show } = mount(at([turn], second));
  await frame();
  const viewport = host.querySelector('[aria-label="Messages"]');
  if (viewport === null) throw new Error("no transcript");
  Object.defineProperty(viewport, "clientHeight", { configurable: true, value: 400 });
  act(() => void viewport.dispatchEvent(new WheelEvent("wheel", { deltaY: -10 })));
  act(() => void viewport.dispatchEvent(new Event("scroll")));
  expect(second).toHaveBeenCalledTimes(1);

  show(at([older, turn], third));
  await act(async () => {
    loaded.resolve(1);
    await loaded.promise;
  });
  await frame();

  expect(second).toHaveBeenCalledTimes(1);
  expect(third).toHaveBeenCalledTimes(1);
});
