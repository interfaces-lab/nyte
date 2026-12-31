// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { expect, test } from "vitest";
import { CODE_COMMAND_NAMES } from "../../shared/code-command-names.ts";
import { buildCommandSpecs, codeMenuState } from "./app-commands.ts";
import type { DebugCommands } from "./window-debug.ts";

test("the command menu names the chat's toggle by what it will do", () => {
  const specs = (chatOpen: boolean) =>
    buildCommandSpecs({
      hasHost: true,
      hasWindows: true,
      currentTab: undefined,
      changedPaths: new Set(),
      paneCount: 1,
      zoomed: false,
      sidebarOpen: true,
      chatOpen,
    }).find((spec) => spec.command === "toggle-chat")?.label;

  expect(specs(false)).toBe("Show Chat");
  expect(specs(true)).toBe("Hide Chat");
});

test("the command menu has every command of the menu bar, under the same name", () => {
  const menu = new Map<string, string>(
    buildCommandSpecs({
      hasHost: true,
      hasWindows: true,
      currentTab: { kind: "file", path: "a.ts" },
      changedPaths: new Set(),
      paneCount: 2,
      zoomed: false,
      sidebarOpen: false,
      chatOpen: false,
    }).map((spec) => [spec.command, spec.label]),
  );
  const named = Object.entries(CODE_COMMAND_NAMES).filter(
    ([command]) => command !== "command-menu",
  );

  expect(named).toEqual(named.map(([command]) => [command, menu.get(command)]));
  expect(menu.get("close-window")).toBe("Close Window");
  expect(menu.get("trigger-completion")).toBe("Trigger Suggestions");
});

test("the menu bar dims what has nothing to act on, and never the command menu", () => {
  const { off } = codeMenuState(
    buildCommandSpecs({
      hasHost: true,
      hasWindows: true,
      currentTab: undefined,
      changedPaths: new Set(),
      paneCount: 1,
      zoomed: false,
      sidebarOpen: false,
      chatOpen: false,
    }),
  );

  expect(off).toEqual(expect.arrayContaining(["save", "close-tab", "find", "close-pane"]));
  expect(off).not.toContain("command-menu");
  expect(off).not.toContain("new-file");
});

test("the commands for tests are there with something to act on, and not against a server without them", () => {
  const specs = (tests: Parameters<typeof buildCommandSpecs>[0]["tests"]) =>
    buildCommandSpecs({
      hasHost: true,
      hasWindows: true,
      currentTab: { kind: "file", path: "a_test.go" },
      changedPaths: new Set(),
      paneCount: 1,
      zoomed: false,
      sidebarOpen: true,
      chatOpen: false,
      tests,
    })
      .filter((spec) => /tests?\b|coverage/iu.test(spec.label))
      .map((spec) => `${spec.label} ${spec.keys?.join("") ?? ""}`.trim());

  expect(specs(undefined)).toEqual([]);
  expect(specs({ running: false, ran: false, covered: false })).toEqual([
    "Run Test at Cursor ⌥⌘T",
    "Run Tests in File ⇧⌥⌘T",
    "Run Tests in File with Coverage",
    "Toggle Tests",
  ]);
  expect(specs({ running: true, ran: true, covered: true })).toEqual([
    "Run Test at Cursor ⌥⌘T",
    "Run Tests in File ⇧⌥⌘T",
    "Run Tests in File with Coverage",
    "Run Last Tests Again ⌥⌘R",
    "Stop Tests ⌥⌘.",
    "Clear Coverage",
    "Toggle Tests",
  ]);
});

test("the debugger's commands are there with something to act on", () => {
  const specs = (debug: DebugCommands | undefined): string[] =>
    buildCommandSpecs({
      hasHost: true,
      hasWindows: true,
      currentTab: { kind: "file", path: "a_test.go" },
      changedPaths: new Set(),
      paneCount: 1,
      zoomed: false,
      sidebarOpen: true,
      chatOpen: false,
      debug,
    })
      .filter((spec) => spec.group === "Debug" || spec.label === "Toggle Debug")
      .map((spec) => `${spec.label} ${spec.keys?.join("") ?? ""}`.trim());

  expect(specs(undefined)).toEqual([]);
  expect(specs({ state: "none", ran: false })).toEqual([
    "Debug Test at Cursor F5",
    "Debug File",
    "Toggle Breakpoint at Cursor F9",
    "Edit Breakpoint at Cursor… ⇧F9",
    "Toggle Debug",
  ]);
  expect(specs({ state: "stopped", ran: true }).slice(4)).toEqual([
    "Debug Last Again",
    "Continue F5",
    "Step Over F10",
    "Step Into F11",
    "Step Out ⇧F11",
    "Run to Cursor",
    "End Program ⇧F5",
    "Toggle Debug",
  ]);
  expect(specs({ state: "running", ran: true }).slice(5)).toEqual([
    "Pause Program",
    "End Program ⇧F5",
    "Toggle Debug",
  ]);
});

test("a file outside the folder is read-only: a stopped program steps on, and has no command at its cursor", () => {
  const debug = buildCommandSpecs({
    hasHost: true,
    hasWindows: true,
    currentTab: { kind: "file", path: "/usr/local/go/src/fmt/print.go" },
    changedPaths: new Set(),
    paneCount: 1,
    zoomed: false,
    sidebarOpen: true,
    chatOpen: false,
    debug: { state: "stopped", ran: true },
  })
    .filter((spec) => spec.group === "Debug")
    .map((spec) => spec.label);

  expect(debug).toEqual([
    "Debug Last Again",
    "Continue",
    "Step Over",
    "Step Into",
    "Step Out",
    "End Program",
  ]);
});
