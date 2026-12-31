import type {
  ActivityRecord,
  ChatsLive,
  ChatsRow,
  ChatsRunView,
  ChatsStep,
  ChatsTurn,
  ChatsWorkChange,
  IdEntry,
  StoreItem,
} from "@nyte-ai/sdk/server";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ApprovalCard } from "./approval-card.tsx";
import { ChatTranscript } from "./transcript.tsx";
import { SubagentsContext } from "./tools/subagent-call.tsx";
import type { Subagents } from "./tools/subagent-call.tsx";
import { QuestionCard } from "./question-card.tsx";
import { useQuestionDock } from "@nyte-ai/sdk/react";
import { SecretCard } from "./secret-card.tsx";
import type { FeedState } from "@nyte-ai/sdk/react";
import { ManageProviders } from "../models/picker.tsx";

const noopAct = (): Promise<void> => Promise.resolve();

function AskedQuestion({ record }: { readonly record: ActivityRecord }): ReactElement | null {
  const dock = useQuestionDock([record], noopAct);

  return dock === undefined ? null : <QuestionCard dock={dock} />;
}

function readyWork(
  turn: IdEntry,
  steps: readonly ChatsStep[],
): ReadonlyMap<IdEntry, FeedState<ChatsWorkChange>> {
  return new Map([[turn, { status: "ready", data: { steps: [...steps] } }]]);
}

function shell(key: string, command: string, outcome?: ChatsStep["outcome"]): ChatsStep {
  return {
    key,
    entry: `entry_${key}`,
    created_at: "2026-12-11T16:58:01.000Z",
    kind: "tool",
    name: "shell",
    label: `$ ${command}`,
    tool: { kind: "shell", title: "Shell" },
    input: { command },
    ...(outcome === undefined ? {} : { result: `result_${key}`, outcome }),
  };
}

function sticks(html: string, key: string): boolean {
  return html.includes(`data-row-key="${key}" data-sticky-prompt`);
}

describe("ChatTranscript", () => {
  it("renders a completed turn with work summary, worked duration, markdown, actions, and files changed", () => {
    const startMs = Date.UTC(2026, 11, 11, 14, 0, 0);
    const endMs = startMs + 19_000;

    const runs: readonly ChatsRunView[] = [
      {
        id: "run_1",
        status: "completed",
        created_at: new Date(startMs).toISOString(),
        ended_at: new Date(endMs).toISOString(),
        changes: {
          added: 28,
          removed: 7,
          files: [
            { path: "apps/renderer/src/chat-pages.ts", added: 12, removed: 4 },
            { path: "apps/renderer/src/chat-pages.test.ts", added: 16, removed: 3 },
          ],
        },
      },
    ];

    const turns: readonly ChatsTurn[] = [
      {
        id: "turn_1",
        run: "run_1",
        created_at: new Date(startMs).toISOString(),
        sequence: "1",
        text: "Keep pinned chats visible when I load older conversations.",
        work: { steps: 1, calls: 1, failed: 0, last: "pnpm --dir apps/renderer test" },
        steps: [],
        answer: {
          id: "reply_1",
          created_at: new Date(endMs).toISOString(),
          text: "I updated `displayChats` in `chat-pages.ts`.\n\n- Each chat appears once.",
        },
      },
    ];

    const work = readyWork("turn_1", [
      {
        ...shell("call:1", "pnpm --dir apps/renderer test", "ok"),
        created_at: new Date(startMs + 1000).toISOString(),
      },
      {
        key: "reply_1:0",
        entry: "reply_1",
        created_at: new Date(endMs).toISOString(),
        kind: "text",
        text: "I updated `displayChats` in `chat-pages.ts`.",
      },
    ]);

    const html = renderToStaticMarkup(
      <ChatTranscript turns={turns} runs={runs} work={work} onFork={() => undefined} />,
    );

    expect(html).toContain("Keep pinned chats visible when I load older conversations.");
    expect(html).toContain("pnpm --dir apps/renderer test");
    expect(html.match(/displayChats/gu)).toHaveLength(1);
    expect(html).toContain("Worked for 19s");
    expect(html).toContain("Each chat appears once.");
    expect(html).toContain("Copy reply");
    expect(html).toContain("Fork chat from here");
    expect(html).toContain("2 Files Changed");
    expect(html).toContain("chat-pages.test.ts");
    expect(html).toContain('aria-label="12 added, 4 removed"');
    expect(html).toContain('aria-label="16 added, 3 removed"');
  });

  it("renders a streaming reply with active working status and no settled actions", () => {
    const startIso = "2026-12-11T16:58:00.000Z";
    const runs: readonly ChatsRunView[] = [
      {
        id: "run_live",
        status: "running",
        created_at: startIso,
      },
    ];
    const turns: readonly ChatsTurn[] = [
      {
        id: "turn_live",
        run: "run_live",
        created_at: startIso,
        sequence: "2",
        text: "Check the archive and search results too.",
        work: { steps: 2, calls: 1, failed: 0, last: "Checking archived chats" },
        steps: [],
      },
    ];
    const live: ChatsLive = {
      run: "run_live",
      items: [
        {
          id: "live_text_1",
          kind: "text",
          text: "I'll check how search results handle duplicate IDs.",
        },
      ],
    };

    const work = readyWork("turn_live", [shell("call:1", "rg archived src")]);

    const html = renderToStaticMarkup(
      <ChatTranscript turns={turns} runs={runs} work={work} live={live} />,
    );

    expect(html).toContain("Check the archive and search results too.");
    expect(html).toContain("rg archived src");
    expect(html).toContain("search results handle duplicate IDs.");
    expect(html).toContain('data-row-key="changes"');
    expect(html).not.toContain("Copy reply");
    expect(html).not.toContain("Worked for");
  });

  it("counts down to a retry's next attempt, with the provider's reason as its title", () => {
    const runs: readonly ChatsRunView[] = [
      {
        id: "run_live",
        status: "running",
        created_at: "2026-12-11T16:58:00.000Z",
        retry: {
          attempt: 2,
          until: new Date(Date.now() + 4900).toISOString(),
          reason: "529 overloaded",
        },
      },
    ];
    const turns: readonly ChatsTurn[] = [
      {
        id: "turn_live",
        run: "run_live",
        created_at: "2026-12-11T16:58:00.000Z",
        sequence: "2",
        text: "Go.",
        work: {},
        steps: [],
      },
    ];

    const html = renderToStaticMarkup(
      <ChatTranscript turns={turns} runs={runs} work={readyWork("turn_live", [])} />,
    );

    expect(html).toContain("Retrying in 5 s · attempt 3");
    expect(html).toContain('title="529 overloaded"');
  });

  it("draws a pending steer under the running turn, outside it and never sticky, with the live row below", () => {
    const startIso = "2026-12-11T16:58:00.000Z";
    const runs: readonly ChatsRunView[] = [
      { id: "run_live", status: "running", created_at: startIso },
    ];
    const turns: readonly ChatsTurn[] = [
      {
        id: "turn_live",
        run: "run_live",
        created_at: startIso,
        sequence: "2",
        text: "Check the archive and search results too.",
        work: { steps: 1, calls: 1, failed: 0, last: "Checking archived chats" },
        steps: [],
      },
    ];
    const steered: readonly StoreItem[] = [
      {
        id: "steer_1",
        delivery: "steer",
        text: "Skip pinned chats, those already dedupe.",
      },
    ];

    const html = renderToStaticMarkup(
      <ChatTranscript turns={turns} runs={runs} work={new Map()} steered={steered} />,
    );
    const steer = html.indexOf('data-row-key="prompt:steer_1"');

    expect(html).toContain("Skip pinned chats, those already dedupe.");
    expect(html).toContain("Lands at the next response");
    expect(steer).toBeGreaterThan(html.indexOf("</section>"));
    expect(steer).toBeLessThan(html.indexOf('data-row-key="live"'));
    expect(html.indexOf('data-row-key="live"')).toBeGreaterThan(html.lastIndexOf("</section>"));
    expect(sticks(html, "prompt:turn_live")).toBe(true);
    expect(sticks(html, "prompt:steer_1")).toBe(false);
  });

  it("splits a settled turn into a step group with its verb line and change stats", () => {
    const turn: ChatsTurn = {
      id: "turn_steps",
      run: "run_steps",
      created_at: "2026-12-11T16:58:00.000Z",
      sequence: "3",
      text: "Dedupe the pages",
      work: { steps: 2, calls: 2 },
      steps: [],
    };
    const runs: readonly ChatsRunView[] = [
      {
        id: "run_steps",
        status: "completed",
        created_at: "2026-12-11T16:58:00.000Z",
        ended_at: "2026-12-11T16:58:09.000Z",
      },
    ];
    const work = readyWork("turn_steps", [
      {
        key: "call:e",
        entry: "e1",
        created_at: "2026-12-11T16:58:01.000Z",
        kind: "tool",
        name: "edit",
        label: "edit src/chat-pages.ts",
        tool: { kind: "edit", title: "Edit" },
        input: { path: "/repo/src/chat-pages.ts" },
        result: "r1",
        outcome: "ok",
        edits: [{ path: "/repo/src/chat-pages.ts", status: "modified", added: 3, removed: 1 }],
      },
      shell("call:s", "git diff --stat", "ok"),
    ]);

    const html = renderToStaticMarkup(
      <ChatTranscript turns={[turn]} runs={runs} work={work} cwd="/repo" />,
    );

    expect(html).toContain("Edited");
    expect(html).toContain("chat-pages.ts, ran 1 command");
    expect(html).toContain('aria-label="3 added, 1 removed"');
  });

  it("reads a call cut off by Stop as Stopped, and says the run was stopped", () => {
    const turn: ChatsTurn = {
      id: "turn_stop",
      run: "run_stop",
      created_at: "2026-12-11T16:58:00.000Z",
      sequence: "4",
      text: "Run the long job",
      work: { steps: 1, calls: 1, failed: 1 },
      steps: [],
    };
    const runs: readonly ChatsRunView[] = [
      {
        id: "run_stop",
        status: "stopped",
        created_at: "2026-12-11T16:58:00.000Z",
        ended_at: "2026-12-11T16:58:30.000Z",
      },
    ];
    const work = readyWork("turn_stop", [shell("call:1", "sleep 60", "unknown")]);

    const html = renderToStaticMarkup(<ChatTranscript turns={[turn]} runs={runs} work={work} />);

    expect(html).toContain("sleep 60");
    expect(html).toContain("· Stopped");
    expect(html).toContain('role="status">Run stopped.</div>');
  });

  it("shows a script's nested calls in its card, with their servers, failures and the rest counted", () => {
    const turn: ChatsTurn = {
      id: "turn_script",
      run: "run_script",
      created_at: "2026-12-11T16:58:00.000Z",
      sequence: "6",
      text: "Count the frames",
      work: { steps: 1, calls: 1 },
      steps: [],
    };
    const runs: readonly ChatsRunView[] = [
      {
        id: "run_script",
        status: "completed",
        created_at: "2026-12-11T16:58:00.000Z",
        ended_at: "2026-12-11T16:58:09.000Z",
      },
    ];
    const work = readyWork("turn_script", [
      {
        key: "call:s1",
        entry: "e1",
        created_at: "2026-12-11T16:58:01.000Z",
        kind: "tool",
        name: "codemode",
        label: "codemode",
        tool: { kind: "script", title: "Script", extension: "codemode" },
        input: { code: "return (await tools.mcp__paper__list_frames({})).length;" },
        result: "r1",
        outcome: "ok",
        text: "12",
        calls: [
          {
            id: "s1:0",
            name: "mcp__paper__list_frames",
            label: "mcp__paper__list_frames",
            tool: { kind: "read", title: "List frames", extension: "mcp__paper" },
            input: { page: "Home" },
            outcome: "ok",
            created_at: "2026-12-11T16:58:02.000Z",
          },
          {
            id: "s1:1",
            name: "shell",
            label: "$ exit 3",
            tool: { kind: "shell", title: "Shell" },
            input: { command: "exit 3" },
            outcome: "error",
            text: "Exit code 3.",
            created_at: "2026-12-11T16:58:03.000Z",
          },
        ],
        more_calls: 2,
      },
    ]);

    const html = renderToStaticMarkup(<ChatTranscript turns={[turn]} runs={runs} work={work} />);

    expect(html).toContain('aria-label="Script"');
    expect(html).toContain("4 calls in paper");
    expect(html).toContain("List frames");
    expect(html).toContain("&quot;Home&quot;");
    expect(html).toContain("· Failed");
    expect(html).toContain("Exit code 3.");
    expect(html).toContain("+2 more");
  });

  it("ends a failed run's turn with its failure notice", () => {
    const turn: ChatsTurn = {
      id: "turn_fail",
      run: "run_fail",
      created_at: "2026-12-11T16:58:00.000Z",
      sequence: "5",
      text: "Try again",
      work: {},
      steps: [],
    };
    const runs: readonly ChatsRunView[] = [
      {
        id: "run_fail",
        status: "failed",
        error: "The provider rejected the request: 529 Overloaded",
        created_at: "2026-12-11T16:58:00.000Z",
        ended_at: "2026-12-11T16:58:01.000Z",
      },
    ];

    const html = renderToStaticMarkup(
      <ChatTranscript turns={[turn]} runs={runs} work={readyWork("turn_fail", [])} />,
    );

    expect(html).toContain("The model is temporarily unavailable. Try again shortly.");
  });

  it("offers the recovery a failed run's class names", () => {
    const turn: ChatsTurn = {
      id: "turn_fail",
      run: "run_fail",
      created_at: "2026-12-11T16:58:00.000Z",
      sequence: "5",
      text: "Go on",
      work: {},
      steps: [],
    };
    const failed = (
      failure: ChatsRunView["failure"],
      error: string,
      after: readonly ChatsTurn[] = [],
    ): string =>
      renderToStaticMarkup(
        <ManageProviders value={() => undefined}>
          <ChatTranscript
            turns={[turn, ...after]}
            runs={[
              {
                id: "run_fail",
                status: "failed",
                error,
                ...(failure === undefined ? {} : { failure }),
                created_at: "2026-12-11T16:58:00.000Z",
                ended_at: "2026-12-11T16:58:01.000Z",
              },
            ]}
            work={readyWork("turn_fail", [])}
            scope={{
              chatId: "chat_1",
              readEntry: () => Promise.reject(new Error("unread")),
              recovery: {
                compact: () => Promise.resolve(),
                model: {
                  modelsView: undefined,
                  model: { provider: "anthropic", id: "claude-sonnet-4-5" },
                  thinking: undefined,
                },
              },
            }}
          />
        </ManageProviders>,
      );

    const compact = failed("context_window", "The chat doesn't fit.");
    expect(compact).toContain("This chat no longer fits the model&#x27;s context window.");
    expect(compact).toContain("Compact Chat");

    expect(failed("auth", "401 invalid x-api-key")).toContain("Sign In Again");
    expect(failed("quota", "Your credit balance is too low")).toContain("Choose Another Model");

    const unclassed = failed(undefined, "Request failed: 401 unauthorized");
    expect(unclassed).toContain("The provider rejected the sign-in.");
    expect(unclassed).toContain("Sign In Again");

    const provider = failed("provider", "This request was blocked.");
    expect(provider).toContain('role="alert">This request was blocked.</div>');

    const older = failed("context_window", "The chat doesn't fit.", [
      { ...turn, id: "turn_next", run: "run_next" },
    ]);
    expect(older).toContain("This chat no longer fits the model&#x27;s context window.");
    expect(older).not.toContain("Compact Chat");
  });

  it("draws a subagent's report and a late answer as one line each, never as the owner's prompt, and keeps a mid-run report under the prompt it serves", () => {
    const at = "2026-12-11T16:58:00.000Z";
    const agent: ChatsRow = {
      id: "chat_child",
      title: "Audit the pager",
      parent: "chat_parent",
      created_at: at,
      updated_at: at,
      sequence: "1",
    };
    const subagents: Subagents = {
      family: { rows: [agent], listed: true },
      blocked: new Set(),
      workflows: [],
      models: undefined,
      open: () => undefined,
    };
    const turns: readonly ChatsTurn[] = [
      {
        id: "turn_ask",
        run: "run_1",
        created_at: at,
        sequence: "1",
        text: "Fix it.",
        work: {},
        steps: [],
      },
      {
        id: "turn_report",
        run: "run_1",
        created_at: at,
        sequence: "2",
        from: "chat_child",
        end: "failed",
        text: "The pager audit ran out of budget.",
        work: {},
        steps: [],
      },
      {
        id: "turn_answer",
        run: "run_2",
        created_at: at,
        sequence: "3",
        answers: { question: "Should I squash the 6 commits?" },
        text: "The user answered your earlier question:\nSquash: yes",
        work: {},
        steps: [],
      },
    ];
    const runs: readonly ChatsRunView[] = [
      { id: "run_1", status: "completed", created_at: at },
      { id: "run_2", status: "running", created_at: at },
    ];
    const waiting: StoreItem = {
      id: "item_report",
      delivery: "steer",
      from: "chat_child",
      end: "stopped",
      text: "Half an audit.",
    };
    const shown = (held: boolean): string =>
      renderToStaticMarkup(
        <SubagentsContext value={subagents}>
          <ChatTranscript
            turns={turns}
            runs={runs}
            work={new Map()}
            steered={[waiting]}
            held={held}
            scope={{ chatId: "chat_parent", readEntry: () => Promise.reject(new Error("unread")) }}
          />
        </SubagentsContext>,
      );
    const html = shown(false);

    expect(html.match(/data-testid="turn-user"/gu)).toHaveLength(1);
    expect(html).not.toContain("ran out of budget");
    expect(html).not.toContain("Half an audit");
    expect(html).not.toContain("Squash: yes");
    expect(html).toMatch(/>Failed<\/span>.*Audit the pager/u);
    expect(html).toMatch(
      /Answered<\/span><span[^>]*>Should I squash the 6 commits\?<\/span><span[^>]*>· after the agent moved on/u,
    );
    expect(html).toMatch(/>Stopped<\/span>.*Audit the pager.*· Lands at the next response/u);
    expect(shown(true)).toContain("· Held until your next message");
    expect(shown(true)).not.toContain("Lands at the next response");
    expect(sticks(html, "prompt:turn_ask")).toBe(true);
    expect(html.indexOf('data-row-key="prompt:turn_report"')).toBeLessThan(
      html.indexOf("</section>"),
    );
    expect(html.match(/<section/gu)).toHaveLength(3);
    expect(sticks(html, "prompt:turn_report")).toBe(false);
    expect(sticks(html, "prompt:turn_answer")).toBe(false);
    expect(sticks(html, "prompt:item_report")).toBe(false);
  });

  it("puts one New divider before the first reply past the read mark", () => {
    const turns: readonly ChatsTurn[] = [1, 2, 3].map((index) => ({
      id: `turn_${String(index)}`,
      run: `run_${String(index)}`,
      created_at: "2026-12-11T16:58:00.000Z",
      sequence: String(index * 10),
      text: `Question ${String(index)}`,
      work: { steps: 1 },
      steps: [],
      answer: {
        id: `answer_${String(index)}`,
        created_at: "2026-12-11T16:58:01.000Z",
        sequence: String(index * 10 + 5),
        text: `Answer ${String(index)}`,
      },
    }));
    const runs: readonly ChatsRunView[] = [1, 2, 3].map((index) => ({
      id: `run_${String(index)}`,
      status: "completed",
      created_at: "2026-12-11T16:58:00.000Z",
      ended_at: "2026-12-11T16:58:01.000Z",
    }));
    const shown = (readThrough: string): string =>
      renderToStaticMarkup(
        <ChatTranscript
          turns={turns}
          runs={runs}
          work={new Map(turns.map((turn) => [turn.id, { status: "ready", data: { steps: [] } }]))}
          readThrough={readThrough}
        />,
      );

    const opened = shown("20");
    expect(opened.match(/data-unread-divider/gu)).toHaveLength(1);
    expect(opened).toContain("messages below");
    expect(opened.indexOf("data-unread-divider")).toBeGreaterThan(opened.indexOf("Answer 1"));
    expect(opened.indexOf("data-unread-divider")).toBeLessThan(opened.indexOf("Answer 2"));

    expect(shown("35")).not.toContain("data-unread-divider");
    expect(shown("0")).not.toContain("data-unread-divider");
  });
});

describe("QuestionCard", () => {
  it("renders typed questions with choices, header, description, and actions", () => {
    const record: ActivityRecord = {
      id: "q_1",
      app: "nyte",
      state: "blocked",
      kind: "question",
      title: "Renderer scope",
      questions: [
        {
          header: "Renderer scope",
          question: "Which material should be the default sidebar finish on macOS?",
          options: [{ label: "Glass vibrancy" }, { label: "Classic solid" }],
          multiple: false,
        },
      ],
    };

    const html = renderToStaticMarkup(<AskedQuestion record={record} />);

    expect(html).toContain(">Question<");
    expect(html).toContain("Which material should be the default sidebar finish on macOS?");
    expect(html).not.toContain("Asked by");
    expect(html).toContain("Glass vibrancy");
    expect(html).toContain("Classic solid");
    expect(html).toContain("Dismiss");
    expect(html).toContain("Submit");
  });

  it("disables Submit, with the reason, until the question has an answer", () => {
    const record: ActivityRecord = {
      id: "q_unanswered",
      app: "nyte",
      state: "blocked",
      kind: "question",
      questions: [
        { question: "Which?", options: [{ label: "A" }, { label: "B" }], multiple: false },
      ],
    };

    const html = renderToStaticMarkup(<AskedQuestion record={record} />);
    const submit = html.match(/<button[^>]*data-testid="activity-submit"[^>]*>/)?.[0] ?? "";

    expect(submit).toContain("disabled");
    expect(submit).toContain('title="Choose or type an answer first."');
  });

  it("renders multi-question progress and Next button on first step", () => {
    const record: ActivityRecord = {
      id: "q_multi",
      app: "nyte",
      state: "blocked",
      kind: "question",
      questions: [
        {
          header: "Scope",
          question: "First question?",
          options: [{ label: "Option A" }],
          multiple: true,
        },
        {
          header: "Threshold",
          question: "Second question?",
          options: [{ label: "Option B" }],
          multiple: false,
        },
      ],
    };

    const html = renderToStaticMarkup(<AskedQuestion record={record} />);

    expect(html).toContain("1 of 2 questions");
    expect(html).toContain("First question?");
    expect(html).toContain("Next");
  });

  it("shows one progress segment per question, with the current one marked, and none for a single question", () => {
    const record: ActivityRecord = {
      id: "q_steps",
      app: "nyte",
      state: "blocked",
      kind: "question",
      questions: [
        { header: "Scope", question: "First?", options: [{ label: "A" }] },
        { header: "Threshold", question: "Second?", options: [{ label: "B" }] },
        { header: "Owner", question: "Third?", options: [{ label: "C" }] },
      ],
    };

    const html = renderToStaticMarkup(<AskedQuestion record={record} />);
    const segments = html.match(/<button[^>]*aria-label="[^"]*, question \d"[^>]*>/g) ?? [];

    expect(segments.map((segment) => segment.match(/aria-label="([^"]*)"/)?.[1])).toEqual([
      "Scope, question 1",
      "Threshold, question 2",
      "Owner, question 3",
    ]);
    expect(segments.map((segment) => segment.includes('aria-current="step"'))).toEqual([
      true,
      false,
      false,
    ]);
    expect(segments.join("")).not.toMatch(/>\d</);

    const single = renderToStaticMarkup(
      <AskedQuestion record={{ ...record, questions: record.questions?.slice(0, 1) }} />,
    );
    expect(single).not.toContain('data-slot="questionnaire-steps"');
  });

  it("ends the choices with Type your answer when the question takes the user's own words", () => {
    const typed: ActivityRecord = {
      id: "q_typed",
      app: "nyte",
      state: "blocked",
      kind: "question",
      questions: [{ question: "Which?", options: [{ label: "A" }, { label: "B" }] }],
    };
    const actionsOnly: ActivityRecord = {
      id: "q_actions",
      app: "nyte",
      state: "blocked",
      kind: "question",
      msg: "Go ahead?",
      actions: [{ id: "yes", label: "Yes" }],
    };

    const html = renderToStaticMarkup(<AskedQuestion record={typed} />);

    expect(html.lastIndexOf('placeholder="Type your answer"')).toBeGreaterThan(
      html.lastIndexOf(">B<"),
    );
    expect(html).not.toContain("Type Answer");
    expect(renderToStaticMarkup(<AskedQuestion record={actionsOnly} />)).not.toContain(
      "Type your answer",
    );
  });

  it("marks Type your answer as a radio on a single-choice question and a checkbox on a multiple-choice one, as its other choices", () => {
    const marks = (multiple: boolean): readonly (string | undefined)[] => {
      const html = renderToStaticMarkup(
        <AskedQuestion
          record={{
            id: `q_marks_${String(multiple)}`,
            app: "nyte",
            state: "blocked",
            kind: "question",
            questions: [{ question: "Which?", options: [{ label: "A" }], multiple }],
          }}
        />,
      );

      return (
        html.match(/<input[^>]*data-slot="questionnaire-(?:typed-)?choice-input"[^>]*>/g) ?? []
      ).map((input) => input.match(/type="([^"]*)"/)?.[1]);
    };

    expect(marks(false)).toEqual(["radio", "radio"]);
    expect(marks(true)).toEqual(["checkbox", "checkbox"]);
  });

  it("names the keys: Enter steps through single choices, Cmd+Enter sends what is answered", () => {
    const question = (multiple: boolean): ActivityRecord => ({
      id: `q_keys_${String(multiple)}`,
      app: "nyte",
      state: "blocked",
      kind: "question",
      questions: [{ question: "Which?", options: [{ label: "A" }], multiple }],
    });
    const submitKeys = (record: ActivityRecord): string | undefined =>
      renderToStaticMarkup(<AskedQuestion record={record} />)
        .match(/<button[^>]*data-testid="activity-submit"[^>]*>/)?.[0]
        .match(/aria-keyshortcuts="([^"]*)"/)?.[1];
    const firstOfTwo: ActivityRecord = {
      ...question(false),
      questions: [
        { question: "First?", options: [{ label: "A" }] },
        { question: "Second?", options: [{ label: "B" }], multiple: true },
      ],
    };

    expect(submitKeys(question(false))).toBe("Enter Meta+Enter Control+Enter");
    expect(submitKeys(question(true))).toBe("Meta+Enter Control+Enter");
    expect(submitKeys(firstOfTwo)).toBe("Enter");
  });
});

describe("SecretCard", () => {
  it("renders secret request header, host link, reason, input, lifetime selector, and actions", () => {
    const record: ActivityRecord = {
      id: "sec_1",
      app: "nyte",
      state: "blocked",
      kind: "secret",
      title: "Linear API key",
      msg: "Used to fetch issue details for the release checklist.",
      url: "https://linear.app/settings/api",
      actions: [{ id: "decline", label: "Decline" }],
    };

    const html = renderToStaticMarkup(<SecretCard record={record} onAct={noopAct} />);

    expect(html).toContain("Linear API key");
    expect(html).toContain("Open linear.app");
    expect(html).toContain("Used to fetch issue details for the release checklist.");
    expect(html).toContain("Paste it here");
    expect(html).toContain("Saved to a private file. The model isn&#x27;t shown it.");
    expect(html).toContain("Delete after 24 hours");
    expect(html).toContain("Decline");
    expect(html).toContain(">Save<");
  });
});

describe("ApprovalCard", () => {
  it("renders permission title, command detail, and explicit actions", () => {
    const record: ActivityRecord = {
      id: "perm_1",
      app: "nyte",
      state: "blocked",
      kind: "permission",
      title: "Run this command?",
      msg: "pnpm --dir apps/renderer test --run",
      actions: [
        { id: "once", label: "Allow once" },
        { id: "session", label: "Allow for this session" },
        { id: "deny", label: "Deny" },
      ],
    };

    const html = renderToStaticMarkup(<ApprovalCard record={record} onAct={noopAct} />);

    expect(html).toContain("Run this command?");
    expect(html).toContain("pnpm --dir apps/renderer test --run");
    expect(html).toContain("Allow once");
    expect(html).toContain("Allow for this session");
    expect(html).toContain("Deny");
  });
});
