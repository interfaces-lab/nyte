// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { expect, test } from "vitest";
import { buildCommandSpecs, passesTerminal, shortcutCommand } from "./app-commands.ts";
import type { DebugCommands } from "./window-debug.ts";

function key(init: KeyboardEventInit): KeyboardEvent {
  return new KeyboardEvent("keydown", init);
}

function press(event: KeyboardEvent, mac = true): string | null {
  return shortcutCommand(event, true, true, mac);
}

test("⌃ is ⌘ only where there is no ⌘, and a key a terminal used is left alone", () => {
  const letters = ["w", "p", "k", "n", "t", "o", "f", "b", "\\"];
  const control = (letter: string): KeyboardEvent =>
    key({ key: letter, code: `Key${letter.toUpperCase()}`, ctrlKey: true, cancelable: true });

  expect(letters.map((letter) => press(control(letter)))).toEqual(letters.map(() => null));
  expect(letters.map((letter) => press(control(letter), false))).toEqual([
    "close-tab",
    "quick-open",
    "command-menu",
    "new-file",
    "go-to-workspace-symbol",
    "open-folder",
    "find",
    "toggle-sidebar",
    "split-right",
  ]);

  for (const mac of [true, false]) {
    const used = control("w");

    used.preventDefault();
    expect(press(used, mac)).toBeNull();
    expect(press(key({ key: "`", code: "Backquote", ctrlKey: true }), mac)).toBe("toggle-terminal");
    expect(press(key({ key: "~", code: "Backquote", ctrlKey: true, shiftKey: true }), mac)).toBe(
      "new-terminal",
    );
    expect(press(control("g"), mac)).toBe("go-to-line");
    expect(press(key({ key: "Tab", code: "Tab", ctrlKey: true }), mac)).toBe("last-tab");
  }
});

test("a terminal keeps ⌃ with a letter and passes the window's other keys on", () => {
  const passes = (mac: boolean, init: KeyboardEventInit): boolean => passesTerminal(key(init), mac);

  for (const mac of [true, false]) {
    expect(passes(mac, { key: "w", code: "KeyW", ctrlKey: true })).toBe(false);
    expect(passes(mac, { key: "g", code: "KeyG", ctrlKey: true })).toBe(false);
    expect(passes(mac, { key: "`", code: "Backquote", ctrlKey: true })).toBe(true);
    expect(passes(mac, { key: "!", code: "Digit1", ctrlKey: true, shiftKey: true })).toBe(true);
  }
  const palette = { key: "P", code: "KeyP", ctrlKey: true, shiftKey: true };

  expect([passes(true, palette), passes(false, palette)]).toEqual([false, true]);
  expect(passes(true, { key: "w", code: "KeyW", metaKey: true })).toBe(true);
  expect(passes(false, { key: "b", code: "KeyB", ctrlKey: true, altKey: true })).toBe(true);
  expect(passes(false, { key: "ArrowUp", code: "ArrowUp", ctrlKey: true, shiftKey: true })).toBe(
    false,
  );
});

test("⌘⌥B shows and hides the docked chat; ⌘B still toggles the sidebar", () => {
  expect(press(key({ key: "∫", code: "KeyB", metaKey: true, altKey: true }))).toBe("toggle-chat");
  expect(press(key({ key: "b", code: "KeyB", ctrlKey: true, altKey: true }), false)).toBe(
    "toggle-chat",
  );
  expect(press(key({ key: "b", code: "KeyB", metaKey: true }))).toBe("toggle-sidebar");
  expect(
    press(key({ key: "B", code: "KeyB", metaKey: true, altKey: true, shiftKey: true })),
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

test("⇧⌘] and ⇧⌘[ step through the tabs", () => {
  const bracket = (code: string): string | null =>
    press(key({ key: "}", code, metaKey: true, shiftKey: true }));

  expect([bracket("BracketRight"), bracket("BracketLeft")]).toEqual(["next-tab", "previous-tab"]);
});

test("⌘T opens the project's symbol search", () => {
  expect(press(key({ key: "t", code: "KeyT", metaKey: true }))).toBe("go-to-workspace-symbol");
  expect(press(key({ key: "T", code: "KeyT", metaKey: true, shiftKey: true }))).toBeNull();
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
  const pressed = (init: KeyboardEventInit) => press(key({ metaKey: true, altKey: true, ...init }));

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
    "End Program ⇧F5",
    "Toggle Debug",
  ]);
  expect(specs({ state: "running", ran: true }).slice(5)).toEqual([
    "Pause Program",
    "End Program ⇧F5",
    "Toggle Debug",
  ]);
  const pressed = (init: KeyboardEventInit) => press(key(init));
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
    press(taken),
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

test("⌥⌘S saves every unsaved file, and the command menu has it and the suggestions", () => {
  expect(press(key({ key: "ß", code: "KeyS", metaKey: true, altKey: true }))).toBe("save-all");
  const specs = buildCommandSpecs({
    hasHost: false,
    hasWindows: false,
    currentTab: { kind: "file", path: "a.ts" },
    changedPaths: new Set(),
    paneCount: 1,
    zoomed: false,
    sidebarOpen: true,
    chatOpen: false,
  });

  expect(specs.map(({ command }) => command)).toEqual(
    expect.arrayContaining(["save-all", "trigger-completion"]),
  );
});
