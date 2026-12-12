import { expect, test } from "vitest";
import { readMcpCall } from "./tool-words.ts";

test.each<[string, string, string, ReturnType<typeof readMcpCall>]>([
  [
    "an MCP tool of this server reads its server and title from its label",
    "mcp_paper_get_selection",
    "paper: Get selection",
    { server: "paper", title: "Get selection" },
  ],
  [
    "an old chat's MCP tool falls back to its name",
    "mcp__linear__list_issues",
    "list_issues",
    { server: "linear", title: "list_issues" },
  ],
  ["a tool that isn't MCP is none", "shell", "shell", null],
])("%s", (_, name, label, expected) => {
  expect(readMcpCall(name, label)).toEqual(expected);
});
