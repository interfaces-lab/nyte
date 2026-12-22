import { expect, test } from "vitest";
import type { ChatsStep } from "../../src/server/client.ts";
import { toolLineText, toolLineWords } from "../../src/view/tool-line-words.ts";
import type { ToolTense } from "../../src/view/tool-words.ts";
import { toolClass } from "../../src/view/step-parts.ts";

const CANVAS: Partial<ChatsStep> = {
  name: "canvas_render",
  tool: { kind: "render", title: "Canvas", extension: "canvas" },
  input: { title: "Revenue" },
};

test("a call reads its verb, then what it acted on relative to the folder", () => {
  expect(toolLineWords({ kind: "read", path: "/repo/src/app.ts" }, "past", "/repo")).toEqual({
    verb: "Read",
    subject: "src/app.ts",
    code: true,
    noun: undefined,
  });
  expect(
    toolLineText(
      toolLineWords({ kind: "shell", command: "cd /repo && npm test" }, "running", "/repo"),
    ),
  ).toBe("Running npm test");
});

test("a call that didn't finish has no verb and ends on its tool's noun", () => {
  expect(toolLineText(toolLineWords({ kind: "edit", path: "a.ts" }, "none", undefined))).toBe(
    "a.ts edit",
  );
  expect(
    toolLineText(
      toolLineWords(
        { kind: "delegate", role: "task", title: "Review", child: null },
        "none",
        undefined,
      ),
    ),
  ).toBe("Review agent");
  expect(toolLineText(toolLineWords({ kind: "pending", tool: "edit" }, "none", undefined))).toBe(
    "edit",
  );
});

test.each<[string, Partial<ChatsStep>, ToolTense, string]>([
  ["a tool with words of its own reads by them", { name: "thread_start" }, "past", "Started chat"],
  [
    "one whose words name a subject reads it",
    { name: "Skill", input: { skill: "a" } },
    "past",
    "Used skill a",
  ],
  [
    "an MCP tool reads its title in its server",
    {
      name: "mcp__linear__list_issues",
      tool: { kind: "other", title: "List issues", extension: "mcp__linear" },
    },
    "past",
    "Ran List issues · linear",
  ],
  [
    "a tool without words reads as its extension's title",
    { name: "deploy_preview", tool: { kind: "other", title: "Deploy preview", extension: "ship" } },
    "past",
    "Deploy preview",
  ],
  ["any other tool reads as ran, by its name", { name: "grep" }, "past", "Ran grep"],
  ["a canvas reads its title while it renders", CANVAS, "running", "Rendering Revenue"],
  [
    "a call that redraws a canvas updates it",
    { ...CANVAS, input: { title: "Revenue", canvas: "cv_1" } },
    "past",
    "Updated Revenue",
  ],
  ["a call that didn't finish reads as its tool's title", CANVAS, "none", "Canvas"],
  [
    "a script that didn't finish reads as a script",
    { name: "codemode", tool: { kind: "script" } },
    "none",
    "Script",
  ],
])("%s", (_, step, tense, line) => {
  const called = toolClass({
    key: "call:a",
    entry: "entry_1",
    created_at: "",
    kind: "tool",
    ...step,
  });

  expect(toolLineText(toolLineWords(called, tense, undefined))).toBe(line);
});
