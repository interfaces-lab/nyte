import type {
  ActivityRecord,
  ChatsLive,
  ChatsRunView,
  ChatsStep,
  ChatsTurn,
  StoreItem,
} from "@nyte-ai/sdk/server";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ApprovalCard } from "./approval-card.tsx";
import { ChatTranscript } from "./chat-transcript.tsx";
import { QuestionCard } from "./question-card.tsx";
import { SecretCard } from "./secret-card.tsx";
import { WorkSummary } from "./work-summary.tsx";

const noopAct = (): Promise<void> => Promise.resolve();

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
        answer: {
          id: "reply_1",
          created_at: new Date(endMs).toISOString(),
          text: "I updated `displayChats` in `chat-pages.ts`.\n\n- Each chat appears once.",
        },
      },
    ];

    const html = renderToStaticMarkup(
      <ChatTranscript turns={turns} runs={runs} onFork={() => undefined} />,
    );

    expect(html).toContain("Keep pinned chats visible when I load older conversations.");
    expect(html).toContain("Ran");
    expect(html).toContain("pnpm --dir apps/renderer test");
    expect(html).toContain("Worked for 19s");
    expect(html).toContain("displayChats");
    expect(html).toContain("Each chat appears once.");
    expect(html).toContain("Copy reply");
    expect(html).toContain("Fork chat from here");
    expect(html).toContain("2 Files Changed");
    expect(html).toContain("chat-pages.ts");
    expect(html).toContain("chat-pages.test.ts");
    expect(html).toContain("+12");
    expect(html).toContain("-4");
    expect(html).toContain("+16");
    expect(html).toContain("-3");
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

    const html = renderToStaticMarkup(<ChatTranscript turns={turns} runs={runs} live={live} />);

    expect(html).toContain("Check the archive and search results too.");
    expect(html).toContain("Working");
    expect(html).toContain("Checking archived chats");
    expect(html).toContain("search results handle duplicate IDs.");
    expect(html).not.toContain("Copy reply");
    expect(html).not.toContain("Worked for");
  });

  it("renders pending steered user messages at the bottom of the transcript", () => {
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
      <ChatTranscript turns={turns} runs={runs} steered={steered} />,
    );

    expect(html).toContain("Skip pinned chats, those already dedupe.");
    expect(html).toContain('data-pending="true"');
    expect(html).toContain("Lands at the next response");
  });

  it("renders expanded steps inside WorkSummary when running with steps", () => {
    const turn: ChatsTurn = {
      id: "turn_steps",
      run: "run_steps",
      created_at: "2026-12-11T16:58:00.000Z",
      sequence: "3",
      text: "Verify files",
      work: { steps: 2, calls: 1, failed: 0, last: "Reading chat-pages.ts" },
    };
    const steps: readonly ChatsStep[] = [
      {
        key: "s1",
        entry: "e1",
        created_at: "2026-12-11T16:58:01.000Z",
        kind: "thinking",
        text: "Inspecting deduplication order.",
      },
      {
        key: "s2",
        entry: "e2",
        created_at: "2026-12-11T16:58:02.000Z",
        kind: "tool",
        name: "read",
        label: "apps/renderer/src/chat-pages.ts",
        tool: { kind: "read", title: "apps/renderer/src/chat-pages.ts" },
        outcome: "ok",
      },
    ];

    const html = renderToStaticMarkup(<WorkSummary turn={turn} running steps={steps} />);

    expect(html).toContain("Working");
    expect(html).toContain("Reading chat-pages.ts");
    expect(html).toContain("Inspecting deduplication order.");
    expect(html).toContain("Read");
    expect(html).toContain("apps/renderer/src/chat-pages.ts");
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

    const html = renderToStaticMarkup(<QuestionCard record={record} onAct={noopAct} />);

    expect(html).toContain("Question");
    expect(html).toContain("Which material should be the default sidebar finish on macOS?");
    expect(html).toContain("Asked by this chat");
    expect(html).toContain("Glass vibrancy");
    expect(html).toContain("Classic solid");
    expect(html).toContain("Dismiss");
    expect(html).toContain("Submit");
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

    const html = renderToStaticMarkup(<QuestionCard record={record} onAct={noopAct} />);

    expect(html).toContain("1 of 2 questions");
    expect(html).toContain("First question?");
    expect(html).toContain("Next");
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
    expect(html).toContain("Saved to a private file only the agent&#x27;s commands can read.");
    expect(html).toContain("Delete after 24 hours");
    expect(html).toContain("Decline");
    expect(html).toContain("Save");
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
