import type { ChatsStep } from "@nyte-ai/sdk/server";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { TranscriptScopeContext } from "../transcript-context.ts";
import { showsTool, stepMessages } from "@nyte-ai/sdk/view";
import { ToolCallView } from "./tool-call.tsx";
import { searchResults } from "./web-call.tsx";

const SEARCHED = [
  "## [Electron releases](https://www.electronjs.org/releases)\nPublished: 2026-12-01T00:00:00.000Z\n\nElectron 45 is out.",
  "## [https://github.com/electron/electron](https://github.com/electron/electron)",
  "## [Node.js](https://nodejs.org/en)",
  "## [React](https://react.dev/blog)",
  "## [MDN](https://developer.mozilla.org/)",
].join("\n\n");

function row(step: Partial<ChatsStep>): string {
  const [message] = stepMessages({
    steps: [
      {
        key: "call:c1",
        entry: "entry_1",
        created_at: "2026-12-11T16:58:01.000Z",
        kind: "tool",
        result: "entry_2",
        tool: { kind: "fetch", extension: "web" },
        ...step,
      },
    ],
    live: [],
    answer: undefined,
    run: "completed",
  });

  if (message === undefined || !showsTool(message)) throw new Error("The step isn't a tool.");

  return renderToStaticMarkup(
    <TranscriptScopeContext value={{ chatId: "chat_1", readEntry: () => new Promise(() => {}) }}>
      <ToolCallView message={message} cwd="/repo" />
    </TranscriptScopeContext>,
  );
}

test("a search's hits are read from the heading each starts with; a bare URL has no title", () => {
  expect(searchResults(SEARCHED).slice(0, 2)).toEqual([
    { url: "https://www.electronjs.org/releases", title: "Electron releases" },
    { url: "https://github.com/electron/electron", title: undefined },
  ]);
  expect(searchResults("No search results found. Try a different query.")).toEqual([]);
});

test("a search shows its query and its first four sites, with a count of the rest", () => {
  const html = row({
    name: "web_search",
    input: { query: "electron 45" },
    outcome: "ok",
    text: SEARCHED,
  });

  expect(html).toContain("electron 45");
  expect(html.match(/<a /gu)?.length).toBe(4);
  expect(html).toContain('href="https://www.electronjs.org/releases"');
  expect(html).toContain('title="Electron releases"');
  expect(html).toContain(">electronjs.org<");
  expect(html).toContain("+1 more");
});

test("a fetch reads as the page it read: its site and path", () => {
  const html = row({
    name: "web_fetch",
    input: { url: "https://www.example.com/docs/start" },
    outcome: "ok",
    text: "# Start",
  });

  expect(html).toContain('href="https://www.example.com/docs/start"');
  expect(html).toContain(">example.com<");
  expect(html).toContain(">/docs/start<");
});

const CLAUDE_SEARCH = [
  'Web search results for query: "electron 45"',
  "",
  'Links: [{"title":"Electron releases","url":"https://www.electronjs.org/releases"},{"title":"https://github.com/electron/electron","url":"https://github.com/electron/electron"},{"url":"https://nodejs.org/en"},{"title":"React","url":"https://react.dev/blog"},{"title":"MDN","url":"https://developer.mozilla.org/"}]',
  "",
  "Electron 45 shipped in December.",
  "",
  'Links: [{"title":"Electron releases","url":"https://www.electronjs.org/releases"}]',
].join("\n");

test("Claude Code's web search results are read from its Links lines, once each", () => {
  expect(searchResults(CLAUDE_SEARCH)).toEqual([
    { url: "https://www.electronjs.org/releases", title: "Electron releases" },
    { url: "https://github.com/electron/electron", title: undefined },
    { url: "https://nodejs.org/en", title: undefined },
    { url: "https://react.dev/blog", title: "React" },
    { url: "https://developer.mozilla.org/", title: "MDN" },
  ]);
  expect(searchResults('Links: [{"title":"cut short","url":"https://a.dev"')).toEqual([]);
  expect(searchResults('Links: [{"title":"No URL"}, 4, null]')).toEqual([]);
});
