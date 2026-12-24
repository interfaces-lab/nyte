// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { expect, test } from "vitest";
import { buildCommandSpecs, shortcutCommand } from "./app-commands.ts";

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
