import type { Connection, ConnectionState } from "@nyte-ai/sdk/connect";
import {
  getFiletypeFromFileName,
  getHighlighterIfLoaded,
  preloadHighlighter,
} from "@nyte-ai/ui/diffs";
import type { SupportedLanguages } from "@nyte-ai/ui/diffs";
import type { IconName } from "@nyte-ai/ui/icon";
import type { DocumentHandle } from "./document.tsx";
import { codeHighlighterOptions, editorHighlighterOptions } from "./syntax-themes.ts";
import { baseName } from "./format.ts";
import { MAX_PANES, closeTab, listPanes, tabKey } from "./split-layout.ts";
import type { SplitLayout, Tab } from "./split-layout.ts";

const FIRST_PARSE = '// note\nconst value = call(item.name, "text", 1);\n';

let preloadedThemes = "";
const preloadedLangs = new Set<SupportedLanguages>();

const LSP_FAMILIES: readonly {
  readonly id: string;
  readonly markers?: readonly string[];
  readonly extensions: readonly string[];
}[] = [
  { id: "gopls", markers: ["go.work", "go.mod"], extensions: [".go"] },
  {
    id: "typescript",
    extensions: [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"],
  },
  { id: "rust-analyzer", extensions: [".rs"] },
  { id: "pyright", extensions: [".py"] },
  { id: "sourcekit-lsp", extensions: [".swift"] },
  { id: "clangd", extensions: [".c", ".cc", ".cpp", ".cxx", ".h", ".hpp", ".m", ".mm"] },
];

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
      // WARNING: Highlights holds every language in one module and loads nothing per language, so a language's first parse is its slowest; one is run here, off the path of the first open.
      if (editor.preferredHighlighter !== "highlights") return;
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
  const bestByFamily = new Map<string, { readonly path: string; readonly rank: number }>();

  for (const path of files) {
    if (path.endsWith("/")) continue;
    const fileName = baseName(path);
    const base = fileName.toLowerCase();
    const shikiLang = getFiletypeFromFileName(fileName);

    if (shikiLang !== "text") {
      langCounts.set(shikiLang, (langCounts.get(shikiLang) ?? 0) + 1);
    }

    const depth = path.split("/").length;

    for (const family of LSP_FAMILIES) {
      const isMarker = family.markers?.includes(base) === true;
      const matchesExt = family.extensions.some((suffix) => base.endsWith(suffix));

      if (!isMarker && !matchesExt) continue;
      const rank = depth * 2 + (isMarker ? 0 : 1);
      const current = bestByFamily.get(family.id);

      if (current === undefined || rank < current.rank) {
        bestByFamily.set(family.id, { path, rank });
      }
      break;
    }
  }

  ensureHighlighterPreloaded(
    [...langCounts.entries()]
      .toSorted((left, right) => right[1] - left[1])
      .slice(0, 6)
      .map(([lang]) => lang),
  );

  const targets = [...bestByFamily.values()]
    .toSorted((left, right) => left.rank - right.rank)
    .slice(0, 3);

  for (const target of targets) {
    void connection
      .call("language.status", { folder, path: target.path }, { signal })
      .catch(() => undefined);
  }
}

export function connectionStateText(state: ConnectionState): string {
  switch (state.kind) {
    case "connecting":
      return "Connecting to the Nyte server…";
    case "open":
      return state.sameSchema
        ? `Nyte server ${state.server.version}`
        : `Nyte server ${state.server.version} runs another version of the API`;
    case "away":
      return `The Nyte server is away: ${state.reason}`;
    case "refused":
      return state.message;
    case "closed":
      return "Closed";
    default: {
      const exhaustive: never = state;

      return exhaustive;
    }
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
  /** How many files have agents' edits waiting for review. */
  readonly reviewing?: number;
}

export function shortcutCommand(
  event: KeyboardEvent,
  hasHost: boolean,
  hasWindows: boolean,
): string | null {
  if (
    event.key === "F7" &&
    !event.isComposing &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.altKey
  ) {
    return event.shiftKey ? "review-previous" : "review-next";
  }

  if (event.isComposing || !(event.metaKey || event.ctrlKey)) return null;

  const key = event.key.toLowerCase();

  if (
    event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    !event.shiftKey &&
    (event.code === "Backquote" || event.key === "`")
  ) {
    return "toggle-terminal";
  }

  if (
    event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    event.shiftKey &&
    (event.code === "Backquote" || event.key === "~")
  ) {
    return "new-terminal";
  }

  if (event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && key === "g") {
    return "go-to-line";
  }

  if (event.code === "KeyB" && event.altKey && !event.shiftKey) return "toggle-chat";
  if (event.code === "KeyY" && !event.altKey && !event.shiftKey) return "review-keep";
  if (event.code === "KeyN" && event.altKey && !event.shiftKey) return "review-undo";
  if (event.code === "KeyL" && event.shiftKey && !event.altKey) return "review-comment";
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
  if (event.key === "\\") return "split-right";
  if (key === "w" && !event.shiftKey) return "close-tab-if-open";

  return null;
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

export function buildCommandSpecs(input: CommandSpecsInput): readonly CommandSpec[] {
  const { currentTab } = input;
  const rows: SpecTuple[] = [];
  const push = (...entries: readonly SpecTuple[]): void => {
    rows.push(...entries);
  };

  if (input.hasWindows) {
    push(["new-window", "New Window", "Workspace", "window-app", ["⇧", "⌘", "N"]]);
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
    ["go-to-workspace-symbol", "Go to Symbol in Workspace…", "Navigation", "search", ["⌘", "T"]],
  );

  if (currentTab?.kind === "file") {
    push(
      ["save", "Save File", "Editor", "checkmark", ["⌘", "S"]],
      ["find", "Find in File", "Editor", "search", ["⌘", "F"]],
      ["format-document", "Format Document", "Editor", "sparkle", ["⇧", "⌥", "F"]],
      ["rename-symbol", "Rename Symbol", "Editor", "pencil", ["F2"]],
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

  if (currentTab !== undefined) push(["close-tab", "Close Tab", "Editor", "x", ["⌘", "W"]]);

  if ((input.reviewing ?? 0) > 0) {
    push(
      ["review-next", "Next Edit to Review", "Review", "arrow-down", ["F7"]],
      ["review-previous", "Previous Edit to Review", "Review", "arrow-up", ["⇧", "F7"]],
      ["review-keep-all", "Keep All Edits", "Review", "checkmark"],
    );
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
        input.zoomed ? "Restore Pane" : "Zoom Pane",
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
    ["toggle-terminal", "Toggle Terminal", "Layout", "panel-bottom", ["⌃", "`"]],
    [
      "toggle-chat",
      input.chatOpen ? "Hide Chat" : "Show Chat",
      "Layout",
      "panel-right",
      ["⌥", "⌘", "B"],
    ],
    ["new-terminal", "New Terminal", "Layout", "console", ["⌃", "⇧", "`"]],
    ["toggle-problems", "Toggle Problems", "Layout", "triangle-alert", ["⇧", "⌘", "M"]],
    ["settings", "Settings…", "Application", "settings", ["⌘", ","]],
  );

  return rows.map(spec);
}

const DOCUMENT_COMMANDS: Readonly<Record<string, (document: DocumentHandle) => void>> = {
  "go-to-definition": (document) => document.goToDefinition(),
  "go-to-type-definition": (document) => document.goToTypeDefinition(),
  "go-to-implementation": (document) => document.goToImplementation(),
  "find-references": (document) => document.findReferences(),
  "call-hierarchy": (document) => document.callHierarchy(),
  "parameter-hints": (document) => document.parameterHints(),
  "format-document": (document) => void document.format(),
  "rename-symbol": (document) => document.rename(),
  "quick-fix": (document) => document.codeActions(),
  "trigger-completion": (document) => document.triggerCompletion(),
};

/** Runs a command that acts on the focused editor's document, by the name the menus send. */
export function runDocumentCommand(document: DocumentHandle | undefined, command: string): void {
  if (document !== undefined && Object.hasOwn(DOCUMENT_COMMANDS, command)) {
    DOCUMENT_COMMANDS[command]?.(document);
  }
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
