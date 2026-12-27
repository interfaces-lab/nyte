// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { MenuItemConstructorOptions } from "electron";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
// oxlint-disable-next-line eslint/no-restricted-imports -- the test holds the pages to what both menus name
import { applicationMenuTemplate } from "../../main/app-menu-template.ts";
// oxlint-disable-next-line eslint/no-restricted-imports -- the test holds the pages to what both menus name
import { codeMenuTemplate } from "../../main/code-menu.ts";
import { resolveEditorCommandFromKeyboardEvent, TextDocument } from "@nyte-ai/ui/diffs/edit";
import { Editor, getExtensionField } from "@tiptap/core";
import { attachTerminalInput } from "../code/terminal-session.tsx";
import { listenForWindowKeys } from "../code/window-listener.ts";
import { createComposerEditor } from "../composer/editor-surface.tsx";
import { createEditorCommands } from "../editing/editor-commands.ts";
import { EDITOR_KEYMAP } from "../editing/editor-keymap.ts";
import { parseMarkdown } from "../editing/markdown-parse.ts";
import { markdownExtensions } from "../editing/markdown-schema.ts";
import { createTabKey } from "../editing/tab-key.ts";
import { workbenchKeyCommand } from "../editor/editor-keys.ts";
import { editorKeyCommand } from "../language/intellisense-keys.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { togglesSideChat } from "../side-chat/side-chat-focus.ts";
import { attachInput } from "../terminal/terminal-input.ts";
import { terminalChord } from "../terminal/toggle-terminal.ts";
import { createTerminal, loadEngine } from "../terminal/vt/index.ts";
import { togglesWorkbench } from "../workbench/commands.ts";
import { useWindowCommands } from "./use-window-commands.ts";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

type System = "mac" | "linux";
type Place = "editor" | "terminal" | "document" | "field" | "composer";

const PLACES: readonly Place[] = ["editor", "terminal", "document", "field", "composer"];

const CODES: Readonly<Record<string, readonly [code: string, shifted: string]>> = {
  "`": ["Backquote", "~"],
  "[": ["BracketLeft", "{"],
  "]": ["BracketRight", "}"],
  "\\": ["Backslash", "|"],
  ",": ["Comma", "<"],
  ".": ["Period", ">"],
  ";": ["Semicolon", ":"],
  "-": ["Minus", "_"],
  "=": ["Equal", "+"],
  "0": ["Digit0", ")"],
  "1": ["Digit1", "!"],
  "2": ["Digit2", "@"],
};

const MAC_OPTION_LETTER = "ß";

const NOT_IN_A_MENU = {
  nyte: ["Mod+J", "Mod+Alt+B", "Ctrl+`", "Ctrl+Shift+`"],
  code: [
    "Mod+K",
    "Mod+Y",
    "Mod+Alt+N",
    "Mod+Shift+L",
    "Mod+;",
    "Mod+Shift+;",
    "Mod+Alt+T",
    "Mod+Alt+Shift+T",
    "Mod+Alt+R",
    "Mod+Alt+.",
    "Ctrl+Shift+`",
    "F5",
    "Shift+F5",
    "F7",
    "Shift+F7",
    "F9",
    "Shift+F9",
    "F10",
    "F11",
    "Shift+F11",
  ],
} as const;

const cleanups: (() => void)[] = [];

const engine = await loadEngine(
  await readFile(resolve(import.meta.dirname, "../terminal/vt/ghostty-vt.wasm")),
);

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  for (const cleanup of cleanups.splice(0).toReversed()) cleanup();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

function accelerators(items: readonly MenuItemConstructorOptions[]): string[] {
  return items.flatMap(({ accelerator, submenu }) => [
    ...(typeof accelerator === "string" ? [accelerator] : []),
    ...(Array.isArray(submenu) ? accelerators(submenu) : []),
  ]);
}

function chords(window: "nyte" | "code", system: System): readonly string[] {
  const platform = system === "mac" ? "darwin" : "linux";
  const nothing = (): void => undefined;
  const menu =
    window === "nyte"
      ? applicationMenuTemplate({
          platform,
          name: "Nyte",
          about: nothing,
          dispatch: nothing,
          newWindow: nothing,
          checkForUpdates: nothing,
          openSettings: nothing,
          openLink: nothing,
        })
      : codeMenuTemplate({
          platform,
          name: "Nyte Code",
          command: nothing,
          newWindow: nothing,
          openNyte: nothing,
          about: nothing,
          checkForUpdates: nothing,
          openSettings: nothing,
          openLink: nothing,
          zoom: nothing,
        });
  const named = accelerators(menu).map((accelerator) => {
    const parts = accelerator
      .replace("CommandOrControl", "Mod")
      .replace("Command", "Mod")
      .replace("Control", "Ctrl")
      .replace("Plus", "=")
      .split("+");
    const key = parts.pop() ?? "";

    return [...["Ctrl", "Mod", "Alt", "Shift"].filter((part) => parts.includes(part)), key].join(
      "+",
    );
  });

  return [...new Set([...named, ...NOT_IN_A_MENU[window]])];
}

function press(target: Element, chord: string, system: System): KeyboardEvent {
  const parts = chord.split("+");
  const name = parts.pop() ?? "";
  const shift = parts.includes("Shift");
  const mod = parts.includes("Mod");
  const alt = parts.includes("Alt");
  const [code, shifted] = CODES[name] ?? (name.length === 1 ? [`Key${name}`, name] : [name, name]);
  const typed = shift ? shifted : name.length === 1 ? name.toLowerCase() : name;
  const event = new KeyboardEvent("keydown", {
    key: alt && system === "mac" && name.length === 1 ? MAC_OPTION_LETTER : typed,
    code,
    shiftKey: shift,
    altKey: alt,
    ctrlKey: parts.includes("Ctrl") || (mod && system === "linux"),
    metaKey: mod && system === "mac",
    bubbles: true,
    cancelable: true,
    composed: true,
  });

  act(() => {
    target.dispatchEvent(event);
  });

  return event;
}

function editorPlace(window: "nyte" | "code", mac: boolean): Element {
  const platform = mac ? "darwin" : "linux";
  const tabKey = createTabKey(platform);
  const run = createEditorCommands(platform);
  const text = new TextDocument("a.ts", "one\ntwo\n");
  const fake = {
    getEditState: () => ({ document: text }),
    getViewState: () => ({ selections: [] }),
    applyEdits: () => undefined,
    setSelections: () => undefined,
  };
  const host = document.createElement("div");
  const content = document.createElement("div");

  host.attachShadow({ mode: "open" }).append(content);
  content.contentEditable = "true";
  content.addEventListener("keydown", (event) => {
    const command = resolveEditorCommandFromKeyboardEvent(event, EDITOR_KEYMAP, mac);
    const taken =
      (window === "nyte" && workbenchKeyCommand(event, mac) !== undefined) ||
      editorKeyCommand(event, mac) !== undefined ||
      tabKey.switched(event) ||
      run(event, fake) ||
      (command !== undefined && !command.startsWith("openSearch"));

    if (taken) event.preventDefault();
  });
  document.body.append(host);

  // WARNING: happy-dom gives the window the element inside the shadow tree, and a browser its host.
  const retarget = (event: Event): void => {
    Object.defineProperty(event, "target", { value: host });
  };

  globalThis.window.addEventListener("keydown", retarget, true);
  cleanups.push(() => globalThis.window.removeEventListener("keydown", retarget, true));

  return content;
}

async function terminalPlace(window: "nyte" | "code"): Promise<Element> {
  const nothing = (): void => undefined;
  const terminal = await createTerminal(engine, {
    cols: 80,
    rows: 24,
    cell: { width: 8, height: 16 },
    scrollback: 0,
    palette: { foreground: 0xdd_dd_dd, background: 0x10_10_10, cursor: 0xff_ff_ff, ansi: [] },
    cursor: { style: "block", blink: false },
    newlineMode: false,
    effects: { reply: nothing, title: nothing, colorScheme: () => "dark" },
  });
  const element = document.createElement("div");
  const textarea = document.createElement("textarea");

  element.append(textarea);
  document.body.append(element);
  if (window === "nyte") {
    cleanups.push(
      attachInput({
        terminal,
        element,
        textarea,
        shell: true,
        takesInput: () => true,
        send: nothing,
        typed: nothing,
        focused: nothing,
        copy: nothing,
      }),
    );
  } else {
    cleanups.push(
      attachTerminalInput({
        terminal,
        element,
        textarea,
        takesInput: () => true,
        send: nothing,
        typed: nothing,
        focused: nothing,
      }),
    );
  }

  return textarea;
}

function matches(name: string, event: KeyboardEvent, mac: boolean): boolean {
  const parts = name.split("-");
  const key = parts.pop() ?? "";
  const mod = parts.includes("Mod");

  return (
    key.toLowerCase() === event.key.toLowerCase() &&
    event.shiftKey === parts.includes("Shift") &&
    event.altKey === parts.includes("Alt") &&
    event.ctrlKey === (parts.includes("Ctrl") || (mod && !mac)) &&
    event.metaKey === (parts.some((part) => part === "Cmd" || part === "Meta") || (mod && mac))
  );
}

function textPlace(place: "document" | "composer", mac: boolean): Element {
  const editor =
    place === "composer"
      ? createComposerEditor(new Map())
      : new Editor({
          extensions: markdownExtensions,
          content: parseMarkdown("One two\n").content,
          injectCSS: false,
        });
  const element = document.body.appendChild(document.createElement("div"));

  element.contentEditable = "true";
  cleanups.push(() => editor.destroy());
  // WARNING: ProseMirror reads the platform once, at its import, so the shortcuts are matched here.
  element.addEventListener("keydown", (event) => {
    const taken = editor.extensionManager.extensions.some((extension) => {
      const { name, options, storage } = extension;
      const shortcuts = getExtensionField<
        () => Record<string, (props: { readonly editor: Editor }) => boolean>
      >(extension, "addKeyboardShortcuts", {
        name,
        options,
        storage,
        editor,
        type: editor.schema.nodes[name] ?? editor.schema.marks[name],
      })?.();

      return Object.entries(shortcuts ?? {}).some(
        ([chord, run]) => matches(chord, event, mac) && run({ editor }),
      );
    });

    if (taken) event.preventDefault();
  });

  return element;
}

async function open(window: "nyte" | "code", place: Place, system: System, reviewing = true) {
  const mac = system === "mac";
  const ran: string[] = [];

  vi.spyOn(navigator, "platform", "get").mockReturnValue(mac ? "MacIntel" : "Linux x86_64");
  Object.assign(getShellBridge(), { platform: mac ? "darwin" : "linux" });
  const target =
    place === "editor"
      ? editorPlace(window, mac)
      : place === "terminal"
        ? await terminalPlace(window)
        : place === "field"
          ? document.body.appendChild(document.createElement("input"))
          : textPlace(place, mac);

  if (window === "code") {
    cleanups.push(
      listenForWindowKeys({
        mac,
        hasHost: true,
        hasWindows: true,
        reviewing: () => reviewing,
        run: (command) => ran.push(command),
      }),
    );
  } else {
    const Keys = (): null => {
      useWindowCommands(
        {
          onMenuCommand: (command) => ran.push(command),
          onLayoutAction: (action) =>
            ran.push(`${action.kind}-${"edge" in action ? action.edge : ""}`),
          onOpenFolder: () => undefined,
        },
        mac,
      );

      return null;
    };
    const root = createRoot(document.createElement("div"));
    const listeners = new AbortController();
    const listen = (read: (event: KeyboardEvent) => string | undefined, capture: boolean): void => {
      globalThis.window.addEventListener(
        "keydown",
        (event) => {
          const command = read(event);

          if (command === undefined) return;
          event.preventDefault();
          if (capture) event.stopPropagation();
          ran.push(command);
        },
        { capture, signal: listeners.signal },
      );
    };

    act(() => root.render(<Keys />));
    listen((event) => (togglesSideChat(event, mac) ? "side-chat" : undefined), false);
    listen((event) => (togglesWorkbench(event, mac) ? "workbench" : undefined), false);
    listen((event) => {
      const chord = terminalChord(event);

      return chord === undefined ? undefined : `${chord}-terminal`;
    }, true);
    cleanups.push(() => {
      act(() => root.unmount());
      listeners.abort();
    });
  }

  return (chord: string): string => {
    ran.length = 0;
    const event = press(target, chord, system);

    if (ran.length > 0) return ran.join("+");

    return event.defaultPrevented ? place : "menu";
  };
}

const IN_A_TEXT_FIELD: Readonly<Record<"nyte" | "code", Readonly<Record<string, string>>>> = {
  nyte: {
    "Mod+N": "new-chat",
    "Mod+O": "open-folder",
    "Mod+Shift+A": "archive-chat",
    "Mod+D": "split-end",
    "Mod+Shift+D": "split-bottom",
    "Mod+,": "settings",
    "Mod+B": "toggle-sidebar",
    "Mod+K": "search",
    "Mod+L": "focus-composer",
    "Mod+J": "side-chat",
    "Mod+Alt+B": "workbench",
    "Ctrl+`": "toggle-terminal",
    "Ctrl+Shift+`": "new-terminal",
  },
  code: {
    "Mod+,": "settings",
    "Mod+N": "new-file",
    "Mod+Shift+N": "new-window",
    "Mod+O": "open-folder",
    "Mod+S": "save",
    "Mod+Alt+S": "save-all",
    "Mod+W": "close-tab",
    "Mod+F": "find",
    "Mod+Alt+F": "find-replace",
    "Mod+Alt+L": "change-language-mode",
    "Mod+Shift+P": "command-menu",
    "Mod+K": "command-menu",
    "Mod+B": "toggle-sidebar",
    "Mod+Shift+F": "view-search",
    "Mod+Shift+M": "toggle-problems",
    "Ctrl+`": "toggle-terminal",
    "Ctrl+Shift+`": "new-terminal",
    "Mod+Alt+B": "toggle-chat",
    "Mod+\\": "split-right",
    "Mod+[": "go-back",
    "Mod+]": "go-forward",
    "Mod+P": "quick-open",
    "Mod+Shift+O": "go-to-symbol",
    "Mod+T": "go-to-workspace-symbol",
    "Ctrl+G": "go-to-line",
    "Mod+Shift+]": "next-tab",
    "Mod+Shift+[": "previous-tab",
    "Ctrl+Tab": "last-tab",
    "Mod+;": "debug-step-into",
    "Mod+Shift+;": "debug-step-out",
    "Mod+Alt+T": "run-test",
    "Mod+Alt+Shift+T": "run-file-tests",
    "Mod+Alt+R": "run-last-tests",
    "Mod+Alt+.": "stop-tests",
    F5: "debug-go",
    "Shift+F5": "debug-stop",
    F9: "toggle-breakpoint",
    "Shift+F9": "edit-breakpoint",
    F10: "debug-step-over",
    F11: "debug-step-into",
    "Shift+F11": "debug-step-out",
  },
};

const REVIEW_KEYS: Readonly<Record<string, string>> = {
  "Mod+Y": "review-keep",
  "Mod+Alt+N": "review-undo",
  "Mod+Shift+L": "review-comment",
  F7: "review-next",
  "Shift+F7": "review-previous",
};

const KEPT_BY_THE_PLACE: Readonly<
  Record<"nyte" | "code", Partial<Record<`${System} ${Place}`, readonly string[]>>>
> = {
  nyte: {
    "mac editor": ["Mod+B", "Mod+D"],
    "mac document": ["Mod+B"],
    "linux editor": ["Mod+B", "Mod+D", "Mod+Shift+J"],
    "linux document": ["Mod+B"],
  },
  code: {
    "mac editor": ["Alt+Shift+F", "Alt+Shift+O", "F12", "Mod+F12", "Shift+F12"],
    "mac document": ["Mod+B"],
    "linux editor": ["Alt+Shift+F", "Alt+Shift+O", "F12", "Mod+F12", "Shift+F12"],
    "linux document": ["Mod+B"],
  },
};

function shellKeeps(chord: string, system: System): boolean {
  if (/^(?:Shift\+)?F\d+$|^Ctrl\+G$|^Alt\+Shift\+[FO]$/u.test(chord)) return true;

  return system === "linux" && (/^Mod\+[^+]+$/u.test(chord) || chord in REVIEW_KEYS);
}

function expected(window: "nyte" | "code", place: Place, system: System, chord: string): string {
  if (place === "terminal" && shellKeeps(chord, system)) return "terminal";
  if (KEPT_BY_THE_PLACE[window][`${system} ${place}`]?.includes(chord) === true) return place;
  if (window === "code" && place === "editor" && chord in REVIEW_KEYS) {
    return REVIEW_KEYS[chord] ?? "";
  }

  return IN_A_TEXT_FIELD[window][chord] ?? "menu";
}

describe.each(["nyte", "code"] as const)("the shortcuts of %s", (window) => {
  test.each(
    (["mac", "linux"] as const).flatMap((system) =>
      PLACES.map((place) => [system, place] as const),
    ),
  )("on %s in the %s", async (system, place) => {
    const pressed = await open(window, place, system);
    const keys = chords(window, system);

    expect(Object.fromEntries(keys.map((chord) => [chord, pressed(chord)]))).toEqual(
      Object.fromEntries(keys.map((chord) => [chord, expected(window, place, system, chord)])),
    );
  });
});

test("the editor keeps ⌃Y and ⌃⌥N on Linux while the file has no edits to review", async () => {
  const pressed = await open("code", "editor", "linux", false);

  expect(["Mod+Y", "Mod+Alt+N"].map(pressed)).toEqual(["editor", "editor"]);
});

test.each([
  ["nyte", "O"],
  ["nyte", "B"],
  ["code", "W"],
] as const)("⌃ is nothing to %s on a Mac: ⌃%s", async (window, key) => {
  for (const place of ["terminal", "composer", "field"] as const) {
    const pressed = await open(window, place, "mac");

    expect(pressed(`Ctrl+${key}`)).toBe(place === "terminal" ? "terminal" : "menu");
    for (const cleanup of cleanups.splice(0).toReversed()) cleanup();
  }
});
