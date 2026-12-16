import { expect, test } from "vitest";
import {
  condensedCommand,
  customTool,
  failureNotice,
  readMcpCall,
  workedFor,
} from "../../src/view/tool-words.ts";

test.each<[string, string, string, ReturnType<typeof readMcpCall>]>([
  [
    "an MCP tool of this server reads its server and title from its label",
    "mcp__paper__get_selection",
    "paper: Get selection",
    { server: "paper", title: "Get selection" },
  ],
  [
    "an older chat's MCP tool reads them from its label too",
    "mcp_paper_get_selection",
    "paper: Get selection",
    { server: "paper", title: "Get selection" },
  ],
  [
    "an MCP tool whose label names no server falls back to its name",
    "mcp__linear__list_issues",
    "list_issues",
    { server: "linear", title: "list_issues" },
  ],
  ["a tool that isn't MCP is none", "shell", "shell", null],
])("%s", (_, name, label, expected) => {
  expect(readMcpCall(name, label)).toEqual(expected);
});

test("an MCP tool reads as ran, by its title in its server, whether the title is words or a name", () => {
  expect(customTool("linear: List issues")).toEqual({
    verbs: { running: "Running", past: "Ran" },
    name: "List issues",
    server: "linear",
  });
  expect(customTool("linear: list_issues")).toMatchObject({
    name: "list_issues",
    server: "linear",
  });
  expect(customTool("Rendering Usage: last week")).toEqual({
    verbs: { running: "Rendering Usage: last week", past: "Rendering Usage: last week" },
  });
});

test("the server's chat and job tools read by what they did, not by their names", () => {
  expect(customTool("thread_start").verbs).toEqual({
    running: "Starting chat",
    past: "Started chat",
  });
  expect(customTool("thread_list").verbs.past).toBe("Listed chats");
  expect(customTool("job").verbs.past).toBe("Checked job");
});

test.each<[string, string]>([
  ["/bin/zsh -lc 'pnpm test'", "pnpm test"],
  ["bash -c 'ls -la'", "ls -la"],
  [String.raw`sh -c "echo \"hi\" \$HOME"`, 'echo "hi" $HOME'],
  [String.raw`dash -c 'echo '\''quoted'\'''`, "echo 'quoted'"],
  ["/bin/zsh -lc 'cd /repo && pnpm test'", "pnpm test"],
  ["/bin/zsh -lc 'rg -n foo\n  src'", "rg -n foo src"],
  ["/bin/zsh -lc 'a' && echo b", "/bin/zsh -lc 'a' && echo b"],
  ["bash script.sh", "bash script.sh"],
  ["bash -x -c 'ls'", "bash -x -c 'ls'"],
])("condensedCommand(%j) is %j", (command, expected) => {
  expect(condensedCommand(command, "/repo")).toBe(expected);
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

test("Worked for rounds a turn's time up to the second and counts hours", () => {
  expect(workedFor(400)).toBe("Worked for 1s");
  expect(workedFor(18_200)).toBe("Worked for 19s");
  expect(workedFor(300_000)).toBe("Worked for 5m");
  expect(workedFor(72 * 60_000 + 1)).toBe("Worked for 1h 12m");
});

test("a quota failure says when it resets, until that time has passed", () => {
  const now = Date.UTC(2031, 0, 1);
  const quota = { class: "quota" as const, message: "", resetsAt: now + 134 * 60_000 };

  expect(failureNotice(quota, now).text).toBe("Provider quota reached. Resets in 2h 14m.");
  expect(failureNotice(quota, quota.resetsAt + 1).text).toBe("Provider quota reached.");
  expect(failureNotice({ class: "quota", message: "" }, now).text).toBe("Provider quota reached.");
});
