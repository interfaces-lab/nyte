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
