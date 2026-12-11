import type {
  ChatsEntry,
  ChatsRunView,
  ChatsStep,
  ChatsTurn,
  IdChat,
  IdEntry,
} from "@nyte-ai/sdk/server";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import type { TurnsSnapshot, WorkSnapshot } from "../feeds/types.ts";
import { Prose } from "../markdown/prose.tsx";
import { mentionFileAt } from "../references/message-references.ts";
import { reasoningHeading } from "./reasoning-heading.ts";
import { planningLabel } from "./presentation.ts";
import { thoughtView } from "./thinking-line.tsx";
import { stepCalls, stepEntries, stepItemsFromWork } from "./step-entries.ts";
import { PINNED, nextPin } from "./step-group-pin.ts";
import { stepGroupFacts } from "./step-group-presentation.ts";
import { terminalText } from "./tools/terminal-text.ts";
import {
  IDLE_HISTORY,
  initialMode,
  initialScroll,
  nextHistory,
  sampleScroll,
  settleScroll,
  touchScroll,
  wroteScroll,
} from "./transcript-mode.ts";
import { stickySpans, stuckPrompt } from "./transcript-scroll.ts";
import { Transcript } from "./transcript.tsx";
import type { SubagentSummary } from "./transcript-context.tsx";

const CREATED_AT = "2026-12-11T10:00:00Z";
const CHAT_ID: IdChat = "chat_test";

function baseSnapshot(overrides: Partial<TurnsSnapshot> = {}): TurnsSnapshot {
  return {
    chat: {
      id: CHAT_ID,
      title: "Parity Test",
      folder: "/repo",
      held: false,
    },
    head: "entry_head",
    readThrough: "0",
    turns: [],
    runs: [],
    earlier: undefined,
    inbox: [],
    waiting: 0,
    waitingIds: [],
    live: undefined,
    ...overrides,
  };
}

describe("transcript scroll mode state machine", () => {
  test("initializes in following+opening for end and reading+anchor for anchor", () => {
    expect(initialMode({ kind: "end" })).toEqual({ kind: "following", opening: true });
    expect(initialMode({ kind: "anchor", key: "row_1", offset: 24 })).toEqual({
      kind: "reading",
      anchor: { key: "row_1", element: undefined, top: 24 },
    });
  });

  test("transitions following -> reading on upward reader scroll and back near bottom", () => {
    let state = initialScroll({ kind: "end" });
    state = settleScroll(state, { now: 10, distance: 0, ready: true, anchor: null }).state;
    expect(state.mode).toEqual({ kind: "following", opening: false });

    state = wroteScroll(state, 500, 500);
    state = sampleScroll(state, {
      offset: 500,
      height: 1000,
      clientHeight: 500,
      frameInput: false,
      now: 20,
    }).state;

    state = touchScroll(state, true, 30);
    state = sampleScroll(state, {
      offset: 320,
      height: 1000,
      clientHeight: 500,
      frameInput: false,
      now: 40,
    }).state;
    expect(state.mode).toEqual({ kind: "reading", anchor: null });

    state = touchScroll(state, false, 50);
    state = sampleScroll(state, {
      offset: 498,
      height: 1000,
      clientHeight: 500,
      frameInput: false,
      now: 60,
    }).state;
    expect(state.mode).toEqual({ kind: "following", opening: false });
  });

  test("settleScroll emits end action when following and away from bottom", () => {
    const state = initialScroll({ kind: "end" });
    const settled = settleScroll(state, { now: 100, distance: 120, ready: true, anchor: null });
    expect(settled.action).toEqual({ kind: "end" });
  });

  test("nextHistory pages, backs off on failure, and stalls after three empty loads", () => {
    const step1 = nextHistory(IDLE_HISTORY, {
      kind: "present",
      nearTop: true,
      opening: false,
      now: 1000,
      top: "earlier:t1",
      older: true,
    });
    expect(step1.action).toBe("load");
    expect(step1.pager.loading).toBe(true);

    const failed = nextHistory(step1.pager, { kind: "failed", now: 1000 });
    expect(failed.action).toBe("none");
    expect(failed.pager.stalled).toBe(true);
    expect(failed.pager.retryAt).toBe(2000);

    let pager = IDLE_HISTORY;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const asked = nextHistory(pager, { kind: "asked", top: "earlier:t1", older: true });
      const loaded = nextHistory(asked.pager, { kind: "loaded", count: 0 });
      pager = loaded.pager;
      expect(loaded.action).toBe(attempt < 3 ? "next-frame" : "none");
    }
    expect(pager.stalled).toBe(true);
  });

  test("stickySpans tracks active prompt and handovers", () => {
    const spans = stickySpans([
      { key: "p1", group: "t1", leads: true, sticky: true },
      { key: "a1", group: "t1", leads: false, sticky: false },
      { key: "p2", group: "t2", leads: true, sticky: true },
      { key: "a2", group: "t2", leads: false, sticky: false },
    ]);

    expect(spans.above).toEqual([0, 0, 2, 2]);
    expect(spans.ends.get(0)).toBe(1);
    expect(spans.ends.get(2)).toBe(3);

    const active = stuckPrompt(
      [
        { index: 0, top: 0, height: 60 },
        { index: 2, top: 240, height: 60 },
      ],
      600,
      spans.handovers,
    );
    expect(active).toBe(0);
  });
});

describe("step grouping, presentation, and preview pin", () => {
  test("reasoningHeading extracts a single heading from markdown", () => {
    expect(reasoningHeading("**Inspecting tests**\nLooking at transcript.test.tsx")).toEqual({
      title: "Inspecting tests",
      body: "Looking at transcript.test.tsx",
    });
    expect(reasoningHeading("### Planning\n")).toEqual({
      title: "Planning",
      body: "",
    });
  });

  test("merges consecutive thinking and groups consecutive browser calls", () => {
    const steps: readonly ChatsStep[] = [
      { created_at: CREATED_AT, key: "e1:0", entry: "e1", kind: "thinking", text: "First thought" },
      {
        created_at: CREATED_AT,
        key: "e2:0",
        entry: "e2",
        kind: "thinking",
        text: "Second thought",
      },
      {
        key: "call:b1",
        created_at: CREATED_AT,
        entry: "e3",
        kind: "tool",
        name: "browser_open",
        label: "browser_open https://example.com",
        tool: { kind: "browse" },
        outcome: "ok",
      },
      {
        key: "call:b2",
        created_at: CREATED_AT,
        entry: "e4",
        kind: "tool",
        name: "browser_click",
        label: "browser_click @e1",
        tool: { kind: "browse" },
        outcome: "ok",
      },
    ];

    const items = stepItemsFromWork(steps);
    const entries = stepEntries(stepCalls(items), true);

    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({
      kind: "thinking",
      markdown: "First thought\n\nSecond thought",
    });
    expect(entries[1]?.kind).toBe("browser");
    if (entries[1]?.kind === "browser") {
      expect(entries[1].steps).toHaveLength(2);
    }
  });

  test("computes exact edited/explored/ran and failure summaries", () => {
    const steps: readonly ChatsStep[] = [
      {
        key: "call:r1",
        created_at: CREATED_AT,
        entry: "e1",
        kind: "tool",
        name: "read",
        label: "read /repo/src/app.ts",
        tool: { kind: "read" },
        outcome: "ok",
      },
      {
        key: "call:ed1",
        created_at: CREATED_AT,
        entry: "e2",
        kind: "tool",
        name: "edit",
        label: "edit /repo/src/app.ts",
        tool: { kind: "edit" },
        outcome: "ok",
        edits: [{ path: "/repo/src/app.ts", status: "modified", added: 5, removed: 2 }],
      },
      {
        key: "call:sh1",
        created_at: CREATED_AT,
        entry: "e3",
        kind: "tool",
        name: "shell",
        label: "$ pnpm test",
        tool: { kind: "shell" },
        outcome: "ok",
      },
    ];

    const settled = stepGroupFacts(stepItemsFromWork(steps), false);
    expect(settled.line).toEqual({
      verb: "Edited",
      detail: "app.ts, explored app.ts, ran 1 command",
    });

    const live = stepGroupFacts(stepItemsFromWork(steps), true);
    expect(live.line.verb).toBe("Editing");

    const shellStep = steps[2];

    if (shellStep === undefined) throw new Error("expected shell step");
    const failedSteps: readonly ChatsStep[] = [{ ...shellStep, outcome: "error" }];
    expect(stepGroupFacts(stepItemsFromWork(failedSteps), false).line).toEqual({
      verb: "1 call failed",
      detail: undefined,
    });
  });

  test("step group preview pin unpins on reader upward scroll and repins at bottom", () => {
    let pin = nextPin(PINNED, {
      kind: "scrolled",
      at: 100,
      scrollTop: 200,
      scrollHeight: 344,
      clientHeight: 144,
    });
    expect(pin.pinned).toBe(true);

    pin = nextPin(pin, { kind: "input", at: 150 });
    pin = nextPin(pin, {
      kind: "scrolled",
      at: 180,
      scrollTop: 120,
      scrollHeight: 344,
      clientHeight: 144,
    });
    expect(pin.pinned).toBe(false);

    pin = nextPin(pin, {
      kind: "scrolled",
      at: 500,
      scrollTop: 200,
      scrollHeight: 344,
      clientHeight: 144,
    });
    expect(pin.pinned).toBe(true);
  });
});

describe("terminalText ANSI stripping", () => {
  test("strips SGR codes, carriage return overwrites, backspaces, and CSI erase sequences", () => {
    expect(terminalText("\u001B[32mPASS\u001B[0m tests")).toBe("PASS tests");
    expect(terminalText("loading 10%\rloading 100%")).toBe("loading 100%");
    expect(terminalText("ab\bc")).toBe("ac");
    expect(terminalText("hello world\u001B[5D\u001B[Knyte")).toBe("hello nyte");
    expect(terminalText("\u001B]0;window title\u0007ready")).toBe("ready");
  });
});

describe("Transcript & Prose fixture rendering", () => {
  test("renders Markdown Prose with file citations and code blocks", () => {
    const file = mentionFileAt("/repo/src/index.ts", "file", "/repo");
    const html = renderToStaticMarkup(
      <Prose
        markdown={
          "# Heading\n\nCheck `src/index.ts:12-20` and [docs](https://example.com).\n\n```ts\nconst x = 1;\n```"
        }
        files={[file]}
        cwd="/repo"
      />,
    );

    expect(html).toContain("Heading");
    expect(html).toContain('data-citation="file"');
    expect(html).toContain('data-path="/repo/src/index.ts"');
    expect(html).toContain('data-line-start="12"');
    expect(html).toContain('data-line-end="20"');
    expect(html).toContain("https://example.com");
    expect(html).toContain("const x = 1;");
  });

  test("renders TranscriptSkeleton when loading", () => {
    const html = renderToStaticMarkup(<Transcript chatId={CHAT_ID} snapshot={undefined} loading />);

    expect(html).toContain('aria-label="Loading chat"');
  });

  test("renders all turn part kinds and every tool card variant from fixtures", () => {
    const entriesById = new Map<IdEntry, ChatsEntry>([
      [
        "turn_1",
        {
          id: "turn_1",
          number: 1,
          run: "run_1",
          created_at: "2026-12-11T10:00:00Z",
          message: {
            role: "user",
            parts: [
              {
                type: "text",
                text: "Run [$deploy](/skills/deploy) on @file:///repo/src/app.ts#L10-20 with @current-conversation",
              },
              {
                type: "file",
                path: "https://example.com/screen.png",
                name: "screen.png",
                mime: "image/png",
                size: 1024,
              },
            ],
          },
        },
      ],
      [
        "e_tools",
        {
          id: "e_tools",
          number: 2,
          run: "run_1",
          created_at: "2026-12-11T10:00:02Z",
          message: {
            role: "assistant",
            parts: [
              {
                type: "tool_call",
                id: "c_read",
                name: "read",
                input: { path: "/repo/src/app.ts" },
              },
              {
                type: "tool_call",
                id: "c_edit",
                name: "edit",
                input: { path: "/repo/src/app.ts" },
              },
              {
                type: "tool_call",
                id: "c_shell",
                name: "shell",
                input: { command: "pnpm test --run", description: "Run tests" },
              },
              {
                type: "tool_call",
                id: "c_b1",
                name: "browser_open",
                input: { url: "https://nyte.dev" },
              },
              {
                type: "tool_call",
                id: "c_b2",
                name: "browser_click",
                input: { ref: "@e5" },
              },
              {
                type: "tool_call",
                id: "c_sub",
                name: "delegate_task",
                input: { title: "Audit CSS", chat: "chat_child_1" },
              },
              {
                type: "tool_call",
                id: "c_mcp",
                name: "mcp__linear__list_issues",
                input: { team: "ENG" },
              },
              {
                type: "tool_call",
                id: "c_search",
                name: "web_search",
                input: { query: "stylex layers" },
              },
              {
                type: "tool_call",
                id: "c_fetch",
                name: "web_fetch",
                input: { url: "https://react.dev/reference" },
              },
              {
                type: "tool_call",
                id: "c_question",
                name: "question",
                input: { questions: [{ question: "Deploy to prod?" }] },
              },
              {
                type: "tool_call",
                id: "c_secret",
                name: "secret",
                input: { name: "OPENAI_API_KEY", label: "OpenAI API Key" },
              },
            ],
          },
        },
      ],
      [
        "r_edit",
        {
          id: "r_edit",
          number: 3,
          run: "run_1",
          created_at: "2026-12-11T10:00:03Z",
          message: {
            role: "tool",
            call: "c_edit",
            name: "edit",
            outcome: "ok",
            parts: [{ type: "text", text: "ok" }],
            edits: [
              {
                path: "/repo/src/app.ts",
                status: "modified",
                added: 2,
                removed: 1,
                old: "const a = 1;\n",
                new: "const a = 2;\nconst b = 3;\n",
              },
            ],
          },
        },
      ],
      [
        "r_shell",
        {
          id: "r_shell",
          number: 4,
          run: "run_1",
          created_at: "2026-12-11T10:00:04Z",
          message: {
            role: "tool",
            call: "c_shell",
            name: "shell",
            outcome: "ok",
            parts: [{ type: "text", text: "\u001B[32m12 passed\u001B[0m" }],
          },
        },
      ],
      [
        "r_search",
        {
          id: "r_search",
          number: 5,
          run: "run_1",
          created_at: "2026-12-11T10:00:05Z",
          message: {
            role: "tool",
            call: "c_search",
            name: "web_search",
            outcome: "ok",
            parts: [
              {
                type: "text",
                text: JSON.stringify({
                  results: [
                    { url: "https://react.dev/learn", title: "React" },
                    { url: "https://github.com/facebook/stylex", title: "StyleX" },
                  ],
                }),
              },
            ],
          },
        },
      ],
      [
        "r_question",
        {
          id: "r_question",
          number: 6,
          run: "run_1",
          created_at: "2026-12-11T10:00:06Z",
          message: {
            role: "tool",
            call: "c_question",
            name: "question",
            outcome: "ok",
            parts: [{ type: "text", text: JSON.stringify({ answers: [["Yes, ship it"]] }) }],
          },
        },
      ],
    ]);

    const workSteps: readonly ChatsStep[] = [
      {
        created_at: CREATED_AT,
        key: "e_think:0",
        entry: "e_tools",
        kind: "thinking",
        text: "**Checking files**\nReviewing app.ts",
      },
      {
        key: "call:c_read",
        created_at: CREATED_AT,
        entry: "e_tools",
        kind: "tool",
        name: "read",
        label: "read /repo/src/app.ts",
        tool: { kind: "read" },
        outcome: "ok",
      },
      {
        key: "call:c_edit",
        created_at: CREATED_AT,
        entry: "e_tools",
        kind: "tool",
        name: "edit",
        label: "edit /repo/src/app.ts",
        tool: { kind: "edit" },
        result: "r_edit",
        outcome: "ok",
        edits: [{ path: "/repo/src/app.ts", status: "modified", added: 2, removed: 1 }],
      },
      {
        key: "call:c_shell",
        created_at: CREATED_AT,
        entry: "e_tools",
        kind: "tool",
        name: "shell",
        label: "$ pnpm test --run",
        tool: { kind: "shell" },
        result: "r_shell",
        outcome: "ok",
        text: "\u001B[32m12 passed\u001B[0m",
      },
      {
        key: "call:c_b1",
        created_at: CREATED_AT,
        entry: "e_tools",
        kind: "tool",
        name: "browser_open",
        label: "browser_open https://nyte.dev",
        tool: { kind: "browse" },
        outcome: "ok",
      },
      {
        key: "call:c_b2",
        created_at: CREATED_AT,
        entry: "e_tools",
        kind: "tool",
        name: "browser_click",
        label: "browser_click @e5",
        tool: { kind: "browse" },
        outcome: "ok",
      },
      {
        key: "call:c_mcp",
        created_at: CREATED_AT,
        entry: "e_tools",
        kind: "tool",
        name: "mcp__linear__list_issues",
        label: "linear: List Issues",
        tool: { kind: "other", title: "linear: List Issues" },
        outcome: "ok",
        text: "3 issues found",
      },
      {
        key: "call:c_search",
        created_at: CREATED_AT,
        entry: "e_tools",
        kind: "tool",
        name: "web_search",
        label: "stylex layers",
        tool: { kind: "search" },
        result: "r_search",
        outcome: "ok",
      },
      {
        key: "call:c_fetch",
        created_at: CREATED_AT,
        entry: "e_tools",
        kind: "tool",
        name: "web_fetch",
        label: "https://react.dev/reference",
        tool: { kind: "fetch" },
        outcome: "ok",
      },
      {
        key: "call:c_secret",
        created_at: CREATED_AT,
        entry: "e_tools",
        kind: "tool",
        name: "secret",
        label: "OpenAI API Key",
        tool: { kind: "other" },
        outcome: "ok",
        text: "saved",
      },
      {
        key: "call:c_sub",
        created_at: CREATED_AT,
        entry: "e_tools",
        kind: "tool",
        name: "delegate_task",
        label: "Audit CSS",
        tool: { kind: "delegate" },
        outcome: "ok",
      },
      {
        key: "call:c_question",
        created_at: CREATED_AT,
        entry: "e_tools",
        kind: "tool",
        name: "question",
        label: "Deploy to prod?",
        tool: { kind: "ask" },
        result: "r_question",
        outcome: "ok",
      },
      {
        key: "e_compact",
        created_at: CREATED_AT,
        entry: "e_tools",
        kind: "compaction",
        text: "Earlier discussion summarized.",
      },
    ];

    const workByTurn = new Map<IdEntry, WorkSnapshot>([
      [
        "turn_1",
        {
          head: "entry_head",
          steps: workSteps,
          earlier: undefined,
          live: undefined,
        },
      ],
    ]);

    const subagentsById = new Map<IdChat, SubagentSummary>([
      [
        "chat_child_1",
        {
          id: "chat_child_1",
          title: "Audit CSS",
          state: "done",
          model: "Claude Sonnet",
        },
      ],
    ]);

    const turns: readonly ChatsTurn[] = [
      {
        created_at: CREATED_AT,
        sequence: "1",
        id: "turn_1",
        run: "run_1",
        text: "Run [$deploy](/skills/deploy) on @file:///repo/src/app.ts#L10-20 with @current-conversation",
        branch: { index: 2, count: 3 },
        work: { steps: 13, calls: 11, compacted: true },
        answer: { created_at: CREATED_AT, id: "ans_1", text: "All done! Updated `src/app.ts`." },
      },
      {
        created_at: CREATED_AT,
        sequence: "2",
        id: "turn_2",
        run: "run_2",
        text: "Follow-up turn",
        work: {},
      },
    ];

    const runs: readonly ChatsRunView[] = [
      {
        id: "run_1",
        status: "completed",
        created_at: "2026-12-11T10:00:00Z",
        ended_at: "2026-12-11T10:00:12Z",
        changes: {
          files: [{ path: "src/app.ts", added: 2, removed: 1 }],
          added: 2,
          removed: 1,
        },
      },
      {
        id: "run_2",
        status: "failed",
        error: "This request exceeds the context window limit",
        created_at: "2026-12-11T10:01:00Z",
        ended_at: "2026-12-11T10:01:02Z",
      },
    ];

    const snapshot = baseSnapshot({
      turns,
      runs,
      inbox: [{ id: "in_1", delivery: "steer", text: "Check mobile layout" }],
      live: {
        run: "run_2",
        items: [{ id: "live_1", kind: "text", offset: 0, text: "Streaming reply chunk..." }],
      },
    });

    const html = renderToStaticMarkup(
      <Transcript
        chatId={CHAT_ID}
        snapshot={snapshot}
        density="detailed"
        workByTurn={workByTurn}
        entriesById={entriesById}
        subagentsById={subagentsById}
        unreadTurnId="turn_2"
        onCompact={vi.fn(async () => undefined)}
        onOpenChanges={vi.fn()}
        onFork={vi.fn()}
      />,
    );

    expect(html).toContain("/deploy");
    expect(html).toContain("app.ts:10-20");
    expect(html).toContain("Current conversation");
    expect(html).toContain("screen.png");
    expect(html).toContain("2 / 3");

    expect(thoughtView("**Checking files**\nReviewing app.ts", false, false)).toEqual({
      kind: "folded",
      streaming: false,
      label: "Checking files",
      body: "Reviewing app.ts",
    });
    expect(html).toContain("Reviewing app.ts");
    expect(html).toContain("app.ts");
    expect(html).toContain("Run tests");
    expect(html).toContain("12 passed");
    expect(html).toContain("2 steps");
    expect(html).toContain("List Issues");
    expect(html).toContain("Linear");
    expect(html).toContain("react.dev");
    expect(html).toContain("github.com");
    expect(html).toContain("OpenAI API Key");
    expect(html).toContain("Audit CSS");
    expect(html).toContain("Deploy to prod?");
    expect(html).toContain("Yes, ship it");
    expect(html).toContain("Chat context summarized");

    expect(html).toContain("All done!");
    expect(html).toContain("Worked for 12s");
    expect(html).toContain("1 File Changed");
    expect(html).toContain("Review");
    expect(html).toContain("data-unread-divider");
    expect(html).toContain("context window");
    expect(html).toContain("Compact Chat");
    expect(html).toContain("Streaming reply chunk...");
    expect(html).toContain("Check mobile layout");
  });

  test("renders stopped status marker and live planning turn", () => {
    const stoppedSnapshot = baseSnapshot({
      turns: [
        { created_at: CREATED_AT, sequence: "1", id: "t1", run: "r1", text: "Stop me", work: {} },
      ],
      runs: [{ id: "r1", status: "stopped", created_at: "2026-12-11T10:00:00Z" }],
    });

    const stoppedHtml = renderToStaticMarkup(
      <Transcript chatId={CHAT_ID} snapshot={stoppedSnapshot} />,
    );
    expect(stoppedHtml).toContain("Run stopped.");

    const liveSnapshot = baseSnapshot({
      turns: [
        {
          created_at: CREATED_AT,
          sequence: "1",
          id: "t2",
          run: "r2",
          text: "Start work",
          work: {},
        },
      ],
      runs: [{ id: "r2", status: "running", created_at: "2026-12-11T10:00:00Z" }],
    });

    const liveHtml = renderToStaticMarkup(<Transcript chatId={CHAT_ID} snapshot={liveSnapshot} />);
    expect(liveHtml).toContain('data-row-key="live"');
    expect(liveHtml).toContain('aria-busy="true"');
    const retryHtml = renderToStaticMarkup(
      <Transcript
        chatId={CHAT_ID}
        snapshot={{
          ...liveSnapshot,
          live: {
            run: "r2",
            items: [{ id: "retry_1", kind: "retry", text: "Retry 1 of 3: rate limit" }],
          },
        }}
      />,
    );
    expect(retryHtml).toContain("Retrying…");
    expect(retryHtml).toContain("Retry 1 of 3: rate limit");
    expect(retryHtml).not.toContain('data-row-key="live"');
    expect(planningLabel(500)).toBe("Planning next moves");
    expect(planningLabel(20_000)).toBe("Taking longer than expected…");
  });
});

test("renders an image-only turn from the watch without reading its entry", () => {
  const snapshot = baseSnapshot({
    turns: [
      {
        id: "turn",
        sequence: "1",
        created_at: CREATED_AT,
        run: "run",
        work: {},
        files: [{ name: "photo.png", path: "/uploads/a & b.png", mime: "image/png", size: 3 }],
      },
    ],
    runs: [{ id: "run", status: "completed", created_at: CREATED_AT }],
  });
  const html = renderToStaticMarkup(<Transcript chatId={CHAT_ID} snapshot={snapshot} />);
  expect(html).toContain("/api/attachments?chat=chat_test&amp;path=%2Fuploads%2Fa+%26+b.png");
});
