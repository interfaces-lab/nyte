import { expect, test } from "vitest";
import { failureNotice, readMcpCall } from "../../src/view/tool-words.ts";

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

test("names a recovery step for the failures the user can fix", () => {
  expect(failureNotice({ class: "context_window", message: "" }).recovery).toBe("compact");
  expect(failureNotice({ class: "auth", message: "" }).recovery).toBe("sign-in");
  expect(failureNotice({ class: "quota", message: "" }).recovery).toBe("switch-model");
  expect(failureNotice({ class: "aborted", message: "" })).toEqual({
    text: "Run stopped.",
    tone: "neutral",
    recovery: undefined,
  });
  expect(failureNotice({ class: "provider", message: "  bad\n  gateway " }).text).toBe(
    "bad gateway",
  );
});
