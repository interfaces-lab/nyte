import type { Connection } from "@nyte-ai/sdk/connect";
import {
  getFiletypeFromFileName,
  getHighlighterIfLoaded,
  preloadHighlighter,
} from "@nyte-ai/ui/diffs";
import type { SupportedLanguages } from "@nyte-ai/ui/diffs";
import type { IconName } from "@nyte-ai/ui/icon";
import type { ShellMenuState } from "../../shared/bridge-contract.ts";
import { CODE_COMMAND_NAMES } from "../../shared/code-command-names.ts";
import { foldCommand } from "../editing/code-folding.ts";
import type { IntellisenseController } from "../language/intellisense.ts";
import { freeKey, primaryModifier } from "../lib/window-keys.ts";
import { servedLanguage } from "../language/languages.ts";
import type { DocumentHandle } from "./document-handle.ts";
import { codeHighlighterOptions, editorHighlighterOptions } from "../editing/syntax-themes.ts";
import { baseName } from "./format.ts";
import type { TestCommands } from "./test-runs.ts";
import type { DebugCommands } from "./window-debug.ts";
import { MAX_PANES, closeTab, listPanes, tabKey } from "./split-layout.ts";
import type { SplitLayout, Tab } from "./split-layout.ts";

const FIRST_PARSE = '// note\nconst value = call(item.name, "text", 1);\n';

let preloadedThemes = "";
const preloadedLangs = new Set<SupportedLanguages>();

export function ensureHighlighterPreloaded(langs: readonly SupportedLanguages[] = []): void {
  const fresh = [...new Set(langs)].filter((lang) => !preloadedLangs.has(lang));
  const code = codeHighlighterOptions();
  const editor = editorHighlighterOptions();
  const themes = [
    ...new Set([code.theme.light, code.theme.dark, editor.theme.light, editor.theme.dark]),
  ];
  const themesKey = themes.join("\n");
  const needsThemes = themesKey !== preloadedThemes;

  if (!needsThemes && fresh.length === 0) return;
  preloadedThemes = themesKey;
  for (const lang of fresh) preloadedLangs.add(lang);

  void preloadHighlighter({
    preferredHighlighter: code.preferredHighlighter,
    themes,
    langs: fresh,
  })
    .then(() => {
      requestIdleCallback(() => {
        const highlighter = getHighlighterIfLoaded({ theme: editor.theme });

        for (const lang of fresh) {
          highlighter?.codeToTokens(FIRST_PARSE, { lang, themes: editor.theme });
        }
      });
    })
    .catch(() => {
      if (needsThemes && preloadedThemes === themesKey) preloadedThemes = "";
      for (const lang of fresh) preloadedLangs.delete(lang);
    });
}

export function preloadWorkspace(
  connection: Connection,
  folder: string,
  files: readonly string[],
  signal: AbortSignal,
): void {
  const langCounts = new Map<SupportedLanguages, number>();
  const shallowest = new Map<string, { readonly path: string; readonly depth: number }>();

  for (const path of files) {
    const fileName = baseName(path);
    const shikiLang = getFiletypeFromFileName(fileName);

    if (shikiLang !== "text") {
      langCounts.set(shikiLang, (langCounts.get(shikiLang) ?? 0) + 1);
    }

    const language = servedLanguage(fileName);
    const depth = path.split("/").length;

    if (language !== undefined && depth < (shallowest.get(language)?.depth ?? Infinity)) {
      shallowest.set(language, { path, depth });
    }
  }

  ensureHighlighterPreloaded(
    [...langCounts.entries()]
      .toSorted((left, right) => right[1] - left[1])
      .slice(0, 6)
      .map(([lang]) => lang),
  );

  const targets = [...shallowest.values()]
    .toSorted((left, right) => left.depth - right.depth)
    .slice(0, 3);

  for (const target of targets) {
    void connection
      .call("language.status", { folder, path: target.path }, { signal })
      .catch(() => undefined);
  }
}

interface CommandSpec {
  readonly key: string;
  readonly label: string;
  readonly group: string;
  readonly icon: IconName;
  readonly keys?: readonly string[];
  readonly command: string;
}

interface CommandSpecsInput {
  readonly hasHost: boolean;
  readonly hasWindows: boolean;
  readonly currentTab: Tab | undefined;
  readonly changedPaths: ReadonlySet<string>;
  readonly paneCount: number;
  readonly zoomed: boolean;
  readonly sidebarOpen: boolean;
  readonly chatOpen: boolean;
  readonly terminalOpen?: boolean;
  readonly problemsOpen?: boolean;
  readonly reviewing?: number;
  /** Undefined against a server that has no `tests.list`. */
  readonly tests?: TestCommands | undefined;
  /** Undefined against a server that has no debugger for the editor. */
  readonly debug?: DebugCommands | undefined;
}

const PLAIN_KEYS: Readonly<Record<string, readonly [plain: string, shifted?: string]>> = {
  F5: ["debug-go", "debug-stop"],
  F7: ["review-next", "review-previous"],
  F9: ["toggle-breakpoint", "edit-breakpoint"],
  F10: ["debug-step-over"],
  F11: ["debug-step-into", "debug-step-out"],
};

export function shortcutCommand(
  event: KeyboardEvent,
  hasHost: boolean,
  hasWindows: boolean,
  mac: boolean,
): string | null {
  if (!freeKey(event)) return null;

  if (!event.metaKey && !event.ctrlKey && !event.altKey) {
    const keys = Object.hasOwn(PLAIN_KEYS, event.key) ? PLAIN_KEYS[event.key] : undefined;

    return (event.shiftKey ? keys?.[1] : keys?.[0]) ?? null;
  }

  const key = event.key.toLowerCase();

  if (event.ctrlKey && !event.metaKey && !event.altKey) {
    if (event.key === "Tab" && !event.shiftKey) return "last-tab";
    if (event.code === "Backquote" || event.key === (event.shiftKey ? "~" : "`")) {
      return event.shiftKey ? "new-terminal" : "toggle-terminal";
    }
    if (key === "g" && !event.shiftKey) return "go-to-line";
  }

  if (!primaryModifier(event, mac)) return null;

  if (event.code === "Semicolon" && !event.altKey) {
    return event.shiftKey ? "debug-step-out" : "debug-step-into";
  }

  if (event.code === "KeyB" && event.altKey && !event.shiftKey) return "toggle-chat";
  if (event.code === "KeyS" && event.altKey && !event.shiftKey) return "save-all";
  if (event.code === "KeyT" && event.altKey) return event.shiftKey ? "run-file-tests" : "run-test";
  if (event.code === "KeyR" && event.altKey && !event.shiftKey) return "run-last-tests";
  if (event.code === "KeyL" && event.altKey && !event.shiftKey) return "change-language-mode";
  if (event.code === "Period" && event.altKey && !event.shiftKey) return "stop-tests";
  if (event.code === "KeyY" && !event.altKey && !event.shiftKey) return "review-keep";
  if (event.code === "KeyN" && event.altKey && !event.shiftKey) return "review-undo";
  if (event.code === "KeyL" && event.shiftKey && !event.altKey) return "review-comment";
  if (key === "s" && !event.shiftKey && !event.altKey) return "save";
  if (event.key === ",") return "settings";
  if (key === "n" && event.shiftKey && !event.altKey && hasWindows) return "new-window";
  if (key === "n" && !event.shiftKey && !event.altKey) return "new-file";
  if (key === "o" && event.shiftKey && !event.altKey) return "go-to-symbol";
  if (key === "t" && !event.shiftKey && !event.altKey) return "go-to-workspace-symbol";
  if (key === "o" && !event.shiftKey && !event.altKey && hasHost) return "open-folder";
  if (key === "m" && event.shiftKey && !event.altKey) return "toggle-problems";
  if ((key === "k" && !event.shiftKey) || (key === "p" && event.shiftKey)) return "command-menu";
  if (key === "p" && !event.shiftKey) return "quick-open";
  if (key === "b" && !event.shiftKey) return "toggle-sidebar";
  if (key === "f" && event.shiftKey && !event.altKey) return "view-search";
  if (!event.shiftKey && event.altKey && (key === "f" || event.code === "KeyF")) {
    return "find-replace";
  }
  if (key === "f" && !event.shiftKey && !event.altKey) return "find";
  if (event.shiftKey && !event.altKey && event.code === "BracketRight") return "next-tab";
  if (event.shiftKey && !event.altKey && event.code === "BracketLeft") return "previous-tab";
  if (mac && !event.shiftKey && !event.altKey && event.code === "BracketLeft") return "go-back";
  if (mac && !event.shiftKey && !event.altKey && event.code === "BracketRight") return "go-forward";
  if (event.key === "\\") return "split-right";
  if (key === "w" && !event.shiftKey) return "close-tab";

  return null;
}

/** Whether the window has a use for a key pressed in a terminal, which has no edits to review. */
export function windowUsesKey(event: KeyboardEvent, mac: boolean): boolean {
  if (event.ctrlKey && event.shiftKey && event.code === "Digit1") return true;
  const command = shortcutCommand(event, true, true, mac);

  return command !== null && !command.startsWith("review-");
}

type SpecTuple = readonly [
  key: string,
  label: string,
  group: string,
  icon: IconName,
  keys?: readonly string[],
  command?: string,
];

function spec([key, label, group, icon, keys, command = key]: SpecTuple): CommandSpec {
  return keys === undefined
    ? { key, command, label, group, icon }
    : { key, command, label, group, icon, keys };
}

const NOT_READING: ReadonlySet<string> = new Set([
  "save",
  "find-replace",
  "format-document",
  "organize-imports",
  "rename-symbol",
  "trigger-completion",
  "quick-fix",
  "review-comment",
  "run-test",
  "run-file-tests",
  "cover-file-tests",
  "debug-test",
  "debug-file",
  "toggle-breakpoint",
  "edit-breakpoint",
  "debug-run-to-cursor",
]);

export function buildCommandSpecs(input: CommandSpecsInput): readonly CommandSpec[] {
  const { currentTab } = input;
  const rows: SpecTuple[] = [];
  const push = (...entries: readonly SpecTuple[]): void => {
    rows.push(...entries);
  };

  if (input.hasWindows) {
    push(
      ["new-window", "New Window", "Workspace", "window-app", ["⇧", "⌘", "N"]],
      ["close-window", "Close Window", "Workspace", "x", ["⇧", "⌘", "W"]],
    );
  }
  if (input.hasHost) {
    push(
      ["open-folder", "Open Folder…", "Workspace", "folder-open", ["⌘", "O"]],
      ["open-nyte", "Switch to Nyte", "Workspace", "moon", ["⌃", "⇧", "1"]],
    );
  }

  push(
    ["new-file", "New File…", "Workspace", "file-add", ["⌘", "N"]],
    ["new-folder", "New Folder…", "Workspace", "folder-add"],
    ["search", "Search in Folder", "Workspace", "search", ["⇧", "⌘", "F"], "view-search"],
    ["files", "Show Files", "Workspace", "folder", undefined, "view-files"],
    ["changes", "Show Changes", "Workspace", "git-branch", undefined, "view-changes"],
    ["outline", "Show Outline", "Workspace", "list", undefined, "view-outline"],
    ["collapse-folders", "Collapse Folders", "Workspace", "collapse"],
    ["quick-open", "Go to File…", "Navigation", "file", ["⌘", "P"]],
    ["go-to-workspace-symbol", "Go to Symbol in Folder…", "Navigation", "search", ["⌘", "T"]],
    ["go-back", "Go Back", "Navigation", "arrow-left", ["⌘", "["]],
    ["go-forward", "Go Forward", "Navigation", "arrow-right", ["⌘", "]"]],
  );

  if (currentTab?.kind === "file") {
    push(
      ["save", "Save", "Editor", "checkmark", ["⌘", "S"]],
      ["find", "Find…", "Editor", "search", ["⌘", "F"]],
      ["find-replace", "Find and Replace…", "Editor", "search", ["⌥", "⌘", "F"]],
      ["go-to-symbol", "Go to Symbol…", "Navigation", "list", ["⇧", "⌘", "O"]],
      ["go-to-line", "Go to Line…", "Navigation", "chevron-right", ["⌃", "G"]],
      ["format-document", "Format Document", "Editor", "sparkle", ["⇧", "⌥", "F"]],
      ["fold", "Fold", "Editor", "collapse", ["⌥", "⌘", "["]],
      ["unfold", "Unfold", "Editor", "expand", ["⌥", "⌘", "]"]],
      ["fold-all", "Fold All", "Editor", "collapse", ["⇧", "⌥", "⌘", "["]],
      ["unfold-all", "Unfold All", "Editor", "expand", ["⇧", "⌥", "⌘", "]"]],
      ["organize-imports", "Organize Imports", "Editor", "filters", ["⇧", "⌥", "O"]],
      ["change-language-mode", "Change Language Mode", "Editor", "code-brackets", ["⌥", "⌘", "L"]],
      ["rename-symbol", "Rename Symbol", "Editor", "pencil", ["F2"]],
      ["trigger-completion", "Trigger Suggestions", "Editor", "list", ["⌥", "Esc"]],
      ["parameter-hints", "Trigger Parameter Hints", "Editor", "brackets", ["⇧", "⌘", "Space"]],
      ["go-to-definition", "Go to Definition", "Navigation", "arrow-right", ["F12"]],
      ["go-to-type-definition", "Go to Type Definition", "Navigation", "code-brackets"],
      ["go-to-implementation", "Go to Implementations", "Navigation", "layers", ["⌘", "F12"]],
      ["find-references", "Find All References", "Navigation", "search", ["⇧", "F12"]],
      ["call-hierarchy", "Show Call Hierarchy", "Navigation", "fork", ["⇧", "⌥", "H"]],
      ["quick-fix", "Quick Fix…", "Editor", "lightbulb", ["⌘", "."]],
    );
    if (input.changedPaths.has(currentTab.path)) {
      push(["view-diff", "View Diff", "Editor", "diff"]);
    }
    push(["review-comment", "Comment on Selection", "Review", "pencil", ["⇧", "⌘", "L"]]);
    if ((input.reviewing ?? 0) > 0) {
      push(
        ["review-keep", "Keep Edit", "Review", "checkmark", ["⌘", "Y"]],
        ["review-undo", "Undo Edit", "Review", "x", ["⌥", "⌘", "N"]],
      );
    }
  } else if (currentTab?.kind === "diff") {
    push(["open-editable", "Open Editable File", "Editor", "file-text"]);
  }

  if (currentTab !== undefined || input.paneCount > 1) {
    push(["save-all", "Save All", "Editor", "checkmark", ["⌥", "⌘", "S"]]);
  }
  if (currentTab !== undefined) {
    push(
      ["close-tab", "Close Tab", "Editor", "x", ["⌘", "W"]],
      ["next-tab", "Next Tab", "Navigation", "arrow-right", ["⇧", "⌘", "]"]],
      ["previous-tab", "Previous Tab", "Navigation", "arrow-left", ["⇧", "⌘", "["]],
      ["last-tab", "Last Used Tab", "Navigation", "clock", ["⌃", "⇥"]],
    );
  }

  if ((input.reviewing ?? 0) > 0) {
    push(
      ["review-next", "Next Edit to Review", "Review", "arrow-down", ["F7"]],
      ["review-previous", "Previous Edit to Review", "Review", "arrow-up", ["⇧", "F7"]],
      ["review-keep-all", "Keep All Edits", "Review", "checkmark"],
    );
  }

  if (input.tests !== undefined) {
    if (currentTab?.kind === "file") {
      push(
        ["run-test", "Run Test at Cursor", "Tests", "play", ["⌥", "⌘", "T"]],
        ["run-file-tests", "Run Tests in File", "Tests", "test-tube", ["⇧", "⌥", "⌘", "T"]],
        ["cover-file-tests", "Run Tests in File with Coverage", "Tests", "test-tube"],
      );
    }
    if (input.tests.ran) {
      push(["run-last-tests", "Run Last Tests Again", "Tests", "refresh", ["⌥", "⌘", "R"]]);
    }
    if (input.tests.running) {
      push(["stop-tests", "Stop Tests", "Tests", "square", ["⌥", "⌘", "."]]);
    }
    if (input.tests.covered) {
      push(["clear-coverage", "Clear Coverage", "Tests", "eraser"]);
    }
    push(["toggle-tests", "Toggle Tests", "Layout", "test-tube"]);
  }

  if (input.debug !== undefined) {
    const { state, ran } = input.debug;

    if (currentTab?.kind === "file") {
      push(
        [
          "debug-test",
          "Debug Test at Cursor",
          "Debug",
          "bug",
          state === "none" ? ["F5"] : undefined,
        ],
        ["debug-file", "Debug File", "Debug", "bug"],
        ["toggle-breakpoint", "Toggle Breakpoint at Cursor", "Debug", "square", ["F9"]],
        ["edit-breakpoint", "Edit Breakpoint at Cursor…", "Debug", "pencil", ["⇧", "F9"]],
      );
    }
    if (ran) push(["debug-last", "Debug Last Again", "Debug", "refresh"]);
    if (state === "stopped") {
      push(
        ["debug-go", "Continue", "Debug", "play", ["F5"]],
        ["debug-step-over", "Step Over", "Debug", "step-over", ["F10"]],
        ["debug-step-into", "Step Into", "Debug", "step-into", ["F11"]],
        ["debug-step-out", "Step Out", "Debug", "step-out", ["⇧", "F11"]],
        ["debug-run-to-cursor", "Run to Cursor", "Debug", "arrow-right"],
      );
    }
    if (state === "running") push(["debug-pause", "Pause Program", "Debug", "pause"]);
    if (state !== "none") {
      push(["debug-stop", "End Program", "Debug", "square", ["⇧", "F5"]]);
    }
    push(["toggle-debug", "Toggle Debug", "Layout", "bug"]);
  }

  if (input.paneCount < MAX_PANES) {
    push(
      ["split-right", "Split Right", "Layout", "split-right", ["⌘", "\\"]],
      ["split-down", "Split Down", "Layout", "split-down"],
    );
  }
  if (input.paneCount > 1) {
    push(
      [
        "toggle-zoom",
        input.zoomed ? "Restore Pane" : "Maximize Pane",
        "Layout",
        input.zoomed ? "minimize" : "expand",
      ],
      ["close-pane", "Close Pane", "Layout", "x"],
    );
  }

  push(
    [
      "toggle-sidebar",
      input.sidebarOpen ? "Hide Sidebar" : "Show Sidebar",
      "Layout",
      "panel-left",
      ["⌘", "B"],
    ],
    [
      "toggle-terminal",
      input.terminalOpen === true ? "Hide Terminal" : "Show Terminal",
      "Layout",
      "panel-bottom",
      ["⌃", "`"],
    ],
    [
      "toggle-chat",
      input.chatOpen ? "Hide Chat" : "Show Chat",
      "Layout",
      "panel-right",
      ["⌥", "⌘", "B"],
    ],
    ["new-terminal", "New Terminal", "Layout", "console", ["⌃", "⇧", "`"]],
    [
      "toggle-problems",
      input.problemsOpen === true ? "Hide Problems" : "Show Problems",
      "Layout",
      "triangle-alert",
      ["⇧", "⌘", "M"],
    ],
    ["settings", "Settings…", "Application", "settings", ["⌘", ","]],
    ["restart-onboarding", "Restart Onboarding", "Application", "sparkle"],
  );

  const readOnly = currentTab?.kind === "file" && currentTab.path.startsWith("/");

  return (readOnly ? rows.filter(([key]) => !NOT_READING.has(key)) : rows).map(spec);
}

/** The menu bar offers what the command menu does, under the same names. */
export function codeMenuState(specs: readonly CommandSpec[]): ShellMenuState {
  const names = Object.fromEntries(specs.map((spec) => [spec.command, spec.label]));

  return {
    off: Object.keys(CODE_COMMAND_NAMES).filter(
      (command) => command !== "command-menu" && !Object.hasOwn(names, command),
    ),
    names,
  };
}

const LANGUAGE_COMMANDS: Readonly<
  Record<string, Exclude<keyof IntellisenseController["actions"], "loadSymbols">>
> = {
  "go-to-definition": "goToDefinition",
  "go-to-type-definition": "goToTypeDefinition",
  "go-to-implementation": "goToImplementation",
  "find-references": "findReferences",
  "call-hierarchy": "showCallHierarchy",
  "parameter-hints": "triggerParameterHints",
  "format-document": "formatDocument",
  "organize-imports": "organizeImports",
  "rename-symbol": "startRename",
  "quick-fix": "openCodeActions",
  "trigger-completion": "triggerCompletion",
};

export function runDocumentCommand(document: DocumentHandle | undefined, command: string): void {
  const action = LANGUAGE_COMMANDS[command];
  const fold = foldCommand(command);

  if (fold !== undefined) document?.folding.run(fold);
  else if (action !== undefined) document?.actions()[action]();
}

export function closeDeletedTabs(layout: SplitLayout, deletedPath: string): SplitLayout {
  const clean = deletedPath.endsWith("/") ? deletedPath.slice(0, -1) : deletedPath;
  const prefix = `${clean}/`;
  let next = layout;

  for (const pane of listPanes(layout.root)) {
    for (const tab of pane.content.tabs) {
      if (tab.kind === "terminal") continue;
      if (tab.path === clean || tab.path.startsWith(prefix)) {
        next = closeTab(next, pane.id, tabKey(tab));
      }
    }
  }

  return next;
}
