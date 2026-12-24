// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { expect, test } from "vitest";
import { buildCommandSpecs, shortcutCommand } from "./app-commands.ts";
import type { DebugCommands } from "./window-debug.ts";

function key(init: KeyboardEventInit): KeyboardEvent {
  return new KeyboardEvent("keydown", init);
}

test("⌘⌥B shows and hides the docked chat; ⌘B still toggles the sidebar", () => {
  expect(
    shortcutCommand(key({ key: "∫", code: "KeyB", metaKey: true, altKey: true }), true, true),
  ).toBe("toggle-chat");
  expect(
    shortcutCommand(key({ key: "b", code: "KeyB", ctrlKey: true, altKey: true }), true, true),
  ).toBe("toggle-chat");
  expect(shortcutCommand(key({ key: "b", code: "KeyB", metaKey: true }), true, true)).toBe(
    "toggle-sidebar",
  );
  expect(
    shortcutCommand(
      key({ key: "B", code: "KeyB", metaKey: true, altKey: true, shiftKey: true }),
      true,
      true,
    ),
  ).toBeNull();
});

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

test("⌘T opens the project's symbol search", () => {
  expect(shortcutCommand(key({ key: "t", code: "KeyT", metaKey: true }), true, true)).toBe(
    "go-to-workspace-symbol",
  );
  expect(
    shortcutCommand(key({ key: "T", code: "KeyT", metaKey: true, shiftKey: true }), true, true),
  ).toBeNull();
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
  const pressed = (init: KeyboardEventInit) =>
    shortcutCommand(key({ metaKey: true, altKey: true, ...init }), true, true);

  expect([
    pressed({ key: "†", code: "KeyT" }),
    pressed({ key: "ˇ", code: "KeyT", shiftKey: true }),
    pressed({ key: "®", code: "KeyR" }),
    pressed({ key: "≥", code: "Period" }),
  ]).toEqual(["run-test", "run-file-tests", "run-last-tests", "stop-tests"]);
});

test("the debugger's commands are there with something to act on, and its keys leave a terminal's alone", () => {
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
    "Stop Program ⇧F5",
    "Toggle Debug",
  ]);
  expect(specs({ state: "running", ran: true }).slice(5)).toEqual([
    "Pause Program",
    "Stop Program ⇧F5",
    "Toggle Debug",
  ]);
  const pressed = (init: KeyboardEventInit) => shortcutCommand(key(init), true, true);
  const taken = key({ key: "F10", cancelable: true });

  taken.preventDefault();
  expect([
    pressed({ key: "F5" }),
    pressed({ key: "F5", shiftKey: true }),
    pressed({ key: "F9" }),
    pressed({ key: "F9", shiftKey: true }),
    pressed({ key: "F10" }),
    pressed({ key: "F11" }),
    pressed({ key: "F11", shiftKey: true }),
    pressed({ key: ";", code: "Semicolon", metaKey: true }),
    pressed({ key: ":", code: "Semicolon", metaKey: true, shiftKey: true }),
    pressed({ key: "F5", metaKey: true }),
    shortcutCommand(taken, true, true),
  ]).toEqual([
    "debug-go",
    "debug-stop",
    "toggle-breakpoint",
    "edit-breakpoint",
    "debug-step-over",
    "debug-step-into",
    "debug-step-out",
    "debug-step-into",
    "debug-step-out",
    null,
    null,
  ]);
});
