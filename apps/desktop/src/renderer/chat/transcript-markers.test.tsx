import type {
  ChatsLive,
  ChatsRunView,
  ChatsTurn,
  ChatsWorkChange,
  IdEntry,
} from "@nyte-ai/sdk/server";
import type { FeedState } from "@nyte-ai/sdk/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, test, vi } from "vitest";
import { ChatTranscript } from "./transcript.tsx";

const AT = "2026-12-11T16:58:00.000Z";

const answered: ChatsTurn = {
  id: "turn_1",
  run: "run_1",
  created_at: AT,
  sequence: "1",
  text: "Keep pinned chats visible.",
  work: { steps: 1 },
  steps: [],
  answer: { id: "reply_1", created_at: AT, text: "Pinned chats stay put now." },
};

const completed: ChatsRunView = { id: "run_1", status: "completed", created_at: AT, ended_at: AT };

function steps(
  ...turns: readonly [IdEntry, ChatsWorkChange["steps"]][]
): ReadonlyMap<IdEntry, FeedState<ChatsWorkChange>> {
  return new Map(turns.map(([turn, read]) => [turn, { status: "ready", data: { steps: read } }]));
}

afterEach(() => {
  vi.useRealTimers();
});

test("a compaction is a marker of its own that opens to its summary, under a reply that keeps its actions", () => {
  const compaction: ChatsTurn = {
    id: "entry_summary",
    run: "run_compact",
    created_at: AT,
    sequence: "3",
    work: { compacted: true },
    steps: [],
  };
  const html = renderToStaticMarkup(
    <ChatTranscript
      turns={[answered, compaction]}
      runs={[completed, { ...completed, id: "run_compact" }]}
      work={steps(
        ["turn_1", []],
        [
          "entry_summary",
          [
            {
              key: "entry_summary",
              entry: "entry_summary",
              created_at: AT,
              kind: "compaction",
              text: "The owner is fixing pinned chats.",
            },
          ],
        ],
      )}
    />,
  );

  expect(html).toMatch(/<button[^>]*aria-expanded="false"[^>]*>Chat context summarized/u);
  expect(html).toContain("Copy reply");
  expect(html.match(/data-testid="turn-user"/gu)).toHaveLength(1);
});

test("a chat being summarized says so, after a finished turn and in place of a working turn's live row", () => {
  const live: ChatsLive = {
    run: "run_compact",
    items: [{ id: "entry_summary", kind: "compaction", text: "" }],
  };
  const going: ChatsRunView = { id: "run_compact", status: "running", created_at: AT };

  const asked = renderToStaticMarkup(
    <ChatTranscript
      turns={[answered]}
      runs={[completed, going]}
      work={steps(["turn_1", []])}
      live={live}
    />,
  );

  expect(asked).toContain("Summarizing chat context…");
  expect(asked).toContain("Copy reply");

  const working = renderToStaticMarkup(
    <ChatTranscript
      turns={[{ ...answered, run: "run_compact", answer: undefined }]}
      runs={[going]}
      work={steps(["turn_1", []])}
      live={live}
    />,
  );

  expect(working.match(/Summarizing chat context…/gu)).toHaveLength(1);
  expect(working).not.toContain("aria-busy");
});

test("a quota failure says when the provider resets it", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2031-01-01T00:00:00Z"));

  const html = renderToStaticMarkup(
    <ChatTranscript
      turns={[{ ...answered, answer: undefined }]}
      runs={[
        {
          ...completed,
          status: "failed",
          error: "You have hit your usage limit.",
          failure: "quota",
          resets_at: "2031-01-01T02:14:00Z",
        },
      ]}
      work={steps(["turn_1", []])}
    />,
  );

  expect(html).toContain("Provider quota reached. Resets in 2h 14m.");
});

test("Files Changed counts the files past the ten the server lists", () => {
  const files = Array.from({ length: 10 }, (_, index) => ({
    path: `src/file-${String(index)}.ts`,
    added: 1,
    removed: 0,
  }));
  const html = renderToStaticMarkup(
    <ChatTranscript
      turns={[answered]}
      runs={[{ ...completed, changes: { files, more: 3, added: 13, removed: 0 } }]}
      work={steps(["turn_1", []])}
    />,
  );

  expect(html).toContain("13 Files Changed");
  expect(html).toContain("Show 9 more");
});

test("a run's changed files stay at the end of its turn once another turn follows", () => {
  const html = renderToStaticMarkup(
    <ChatTranscript
      turns={[answered, { ...answered, id: "turn_2", run: "run_2", text: "And then?" }]}
      runs={[
        {
          ...completed,
          changes: { files: [{ path: "src/a.ts", added: 1, removed: 0 }], added: 1, removed: 0 },
        },
        { ...completed, id: "run_2" },
      ]}
      work={steps(["turn_1", []], ["turn_2", []])}
    />,
  );

  expect(html.indexOf("1 File Changed")).toBeGreaterThan(-1);
  expect(html.indexOf("1 File Changed")).toBeLessThan(html.indexOf("And then?"));
});
