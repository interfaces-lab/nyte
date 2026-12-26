import type { ChatsRow, ChatsStep, ModelsView } from "@nyte-ai/sdk/server";
import { turnParts } from "@nyte-ai/sdk/view";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { TranscriptScopeProvider } from "../transcript-context.ts";
import { SubagentGroupView, SubagentsContext } from "./subagent-call.tsx";
import type { Subagents } from "./subagent-call.tsx";
import { ToolCallView } from "./tool-call.tsx";

const PARENT = "chat_parent";

const MODELS: ModelsView = {
  connected: true,
  disabled: [],
  default: { model: { provider: "anthropic", id: "claude-sonnet-4-5" } },
  listings: [],
  providers: [
    {
      id: "anthropic",
      name: "Anthropic",
      configured: true,
      sign_in: [],
      accounts: [],
      models: [
        {
          id: "claude-sonnet-4-5",
          name: "Claude Sonnet 4.5",
          context_window: 200_000,
          max_tokens: 16_384,
        },
      ],
    },
  ],
};

function agent(id: string, title: string, extra: Partial<ChatsRow> = {}): ChatsRow {
  return {
    id,
    title,
    parent: PARENT,
    created_at: "2026-12-11T10:00:02Z",
    updated_at: "2026-12-11T10:00:02Z",
    sequence: "2",
    ...extra,
  };
}

function delegate(extra: Partial<ChatsStep>): ChatsStep {
  return {
    key: "call:c1",
    entry: "entry_call",
    created_at: "2026-12-11T10:00:01Z",
    kind: "tool",
    name: "delegate",
    tool: { kind: "delegate", title: "Delegate" },
    ...extra,
  };
}

function render(
  step: ChatsStep,
  rows: readonly ChatsRow[],
  view: "card" | "line" = "card",
  workflows: Subagents["workflows"] = [],
  since?: string,
): string {
  const message = turnParts({
    steps: [step],
    live: [],
    answer: undefined,
    run: "running",
  }).find((part) => part.kind === "tool");

  if (message === undefined) throw new Error("The step isn't a tool.");

  return renderToStaticMarkup(
    <TranscriptScopeProvider value={{ chatId: PARENT, readEntry: () => new Promise(() => {}) }}>
      <SubagentsContext
        value={{
          family: { rows, listed: true },
          blocked: new Set(),
          workflows,
          open: () => undefined,
          models: MODELS,
          since,
        }}
      >
        {view === "card" ? (
          <SubagentGroupView calls={[message]} parent={PARENT} />
        ) : (
          <ToolCallView call={message} cwd="/repo" />
        )}
      </SubagentsContext>
    </TranscriptScopeProvider>,
  );
}

test("a working agent's card says what the agent is doing now, beside its name and model", () => {
  const html = render(
    delegate({ input: { task: "Audit the lint rules.", title: "Audit lint" }, child: "chat_a" }),
    [
      agent("chat_a", "Audit lint", {
        status: "running",
        folder: "/repo",
        activity: {
          kind: "tool",
          name: "read",
          tool: { kind: "read" },
          input: { path: "/repo/src/chat/transcript.tsx" },
        },
      }),
    ],
  );

  expect(html).toContain("Audit lint");
  expect(html).toContain("Claude Sonnet 4.5");
  expect(html).toContain("Reading transcript.tsx");
  expect(html).not.toContain(">Working<");
});

test("a working agent between steps reads Working, and one that ended on Stop reads Stopped", () => {
  const step = delegate({ input: { task: "Audit the lint rules." }, child: "chat_a" });

  expect(render(step, [agent("chat_a", "Audit", { status: "running" })])).toContain(">Working<");

  const stopped = render(step, [agent("chat_a", "Audit", { status: "stopped" })]);

  expect(stopped).toContain("Stopped");
  expect(stopped).not.toContain("Done");
});

test("a background agent whose row hasn't arrived is starting up, not done", () => {
  const started = delegate({
    input: { task: "Prototype the search index.", background: true },
    child: "chat_new",
    result: "entry_result",
    outcome: "ok",
    ended_at: "2026-12-11T10:00:05Z",
  });

  const early = render(started, [agent("chat_older", "An earlier agent")]);

  expect(early).toContain("Starting up");
  expect(early).not.toContain("Done");

  const offPage = render(started, [
    agent("chat_later", "A later agent", { created_at: "2026-12-11T10:09:00Z" }),
  ]);

  expect(offPage).toContain("Done");
  expect(offPage).not.toContain("Starting up");

  const forked = render(started, [], "card", [], "2026-12-11T11:00:00Z");

  expect(forked).toContain("Done");
  expect(forked).not.toContain("Starting up");
});

test("a workflow says how it does while its record is there, and no more than Ended after", () => {
  const started = delegate({
    input: { title: "Check it all", background: true },
    result: "entry_result",
    outcome: "ok",
    ended_at: "2026-12-11T10:00:05Z",
  });
  const running = {
    kind: "subagent",
    id: "chat_parent/task_w",
    title: "Check it all",
    state: "working",
    live: true,
    stopped: false,
    note: "1 of 3 agents done",
  } as const;
  const rows = [agent("chat_later", "Lint: one", { created_at: "2026-12-11T10:09:00Z" })];

  expect(render(started, rows, "card", [running])).toContain(">Working<");
  expect(render(started, rows)).toContain("Ended");
});

test("a follow-up line names the agent it was sent to", () => {
  const html = render(
    {
      key: "call:c2",
      entry: "entry_call",
      created_at: "2026-12-11T10:01:00Z",
      kind: "tool",
      name: "send",
      label: "send chat_a",
      tool: { kind: "delegate", title: "Send" },
      input: { chat: "chat_a", text: "Also check the tab strip." },
      result: "entry_result",
      outcome: "ok",
    },
    [agent("chat_a", "Audit lint rules")],
    "line",
  );

  expect(html).toContain("Audit lint rules");
  expect(html).not.toContain("Subagent");
});
