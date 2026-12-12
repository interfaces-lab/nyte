import type { ChatsStep, StoreFile } from "@nyte-ai/sdk/server";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { TranscriptScopeContext } from "../transcript-context.ts";
import { stepMessages } from "../work-to-messages.ts";
import { ToolCallView } from "./tool-call.tsx";
import { showsTool } from "./tool-words.ts";

const shot: StoreFile = {
  path: "/srv/attachments/chat_1/01/get_screenshot.png",
  name: "get_screenshot.png",
  mime: "image/png",
  size: 2048,
};

function row(step: Partial<ChatsStep>): string {
  const [message] = stepMessages({
    steps: [
      {
        key: "call:c1",
        entry: "entry_1",
        created_at: "2026-12-11T16:58:01.000Z",
        kind: "tool",
        result: "entry_2",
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

function shown(markup: string): string[] {
  return [...markup.matchAll(/<img src="([^"]*)" alt="([^"]*)"/gu)].map(
    ([, src = "", alt = ""]) => `${alt} ${decodeURIComponent(src.replaceAll("&amp;", "&"))}`,
  );
}

const served = `get_screenshot.png /api/attachments?chat=chat_1&path=${shot.path}`;

test("an MCP call's row shows the image it returned, served from the chat's attachments", () => {
  const markup = row({
    name: "mcp_paper_get_screenshot",
    tool: { kind: "other", title: "Get screenshot", extension: "mcp_paper" },
    outcome: "ok",
    images: [shot],
  });

  expect(shown(markup)).toEqual([served]);
});

test("a read of an image shows the image under its line", () => {
  const markup = row({
    name: "read",
    tool: { kind: "read", title: "Read" },
    input: { path: "shot.png" },
    outcome: "ok",
    text: "shot.png is an image, image/png, 2048 bytes.",
    images: [shot],
  });

  expect(shown(markup)).toEqual([served]);
});

test("a script shows the images its calls returned", () => {
  const markup = row({
    name: "codemode",
    tool: { kind: "script", title: "Script", extension: "codemode" },
    input: { code: "await tools.mcp_paper_get_screenshot({})" },
    outcome: "ok",
    images: [shot],
  });

  expect(shown(markup)).toEqual([served]);
});

test("a failed call or one that returned none shows no image", () => {
  const failed = row({ name: "read", tool: { kind: "read" }, outcome: "error", images: [shot] });
  const plain = row({ name: "read", tool: { kind: "read" }, outcome: "ok", text: "1\thi" });

  expect(shown(failed)).toEqual([]);
  expect(shown(plain)).toEqual([]);
});
