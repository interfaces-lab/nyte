import { Command } from "@nyte-ai/ui/command";
import { SymbolKindGlyph } from "@nyte-ai/ui/editor/symbol-kind";
import type { SymbolKindName } from "@nyte-ai/ui/editor/symbol-kind";
import { FileTypeIcon } from "@nyte-ai/ui/file-type-icon";
import { Icon } from "@nyte-ai/ui/icon";
import type { IconName } from "@nyte-ai/ui/icon";
import { Kbd } from "@nyte-ai/ui/kbd";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { Tabs } from "@nyte-ai/ui/tabs";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";
import { useLayoutEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import { PathDetail } from "../editing/path-detail.tsx";
import { paletteTabStyles } from "../editing/palette-tabs.stylex.ts";
import { fuzzyScore, searchPaths } from "@nyte-ai/sdk/view";
import type { WorkspaceSymbolItem } from "../language/lsp-features.ts";
import { WORKSPACE_SYMBOL_PREFIX } from "./workspace-symbols.ts";
import { outlineNote } from "./outline-unavailable.ts";
import type { WorkspaceSymbolResults } from "./workspace-symbols.ts";

const FILE_MATCH_LIMIT = 50;

interface MenuCommand {
  readonly key: string;
  readonly label: string;
  readonly group: string;
  readonly icon: IconName;
  readonly keys?: readonly string[];
  readonly run: () => void;
}

interface CommandSymbol {
  readonly name: string;
  readonly kind: SymbolKindName;
  readonly detail?: string;
  readonly line: number;
}

interface CommandMenuProps {
  readonly query: string | undefined;
  readonly files: readonly string[];
  readonly filesLoading: boolean;
  /** Why the folder's files could not be listed. */
  readonly filesFailure?: string | undefined;
  /** The server left files out of the listing. */
  readonly filesTruncated?: boolean;
  /** Files to offer first while nothing is typed, the last used one first. */
  readonly recent?: readonly string[];
  readonly commands: readonly MenuCommand[];
  /** Undefined until the file in front has answered with its symbols. */
  readonly symbols?: readonly CommandSymbol[] | undefined;
  readonly symbolsUnavailable?: string | undefined;
  readonly workspaceSymbols?: WorkspaceSymbolResults;
  readonly activeFileLineCount?: number;
  readonly activePath?: string;
  readonly onQueryChange: (query: string) => void;
  readonly onClose: () => void;
  /** What takes the keyboard focus when the menu closes with nothing chosen, as `finalFocus`. */
  readonly returnFocus?: () => HTMLElement | boolean;
  readonly onOpenFile: (path: string, inSplit: boolean) => void;
  readonly onGoToLine?: (line: number, column?: number) => void;
  readonly onOpenSymbol?: (symbol: WorkspaceSymbolItem, inSplit: boolean) => void;
}

type MenuMode =
  | { readonly kind: "commands"; readonly needle: string }
  | { readonly kind: "files"; readonly needle: string }
  | { readonly kind: "symbols"; readonly needle: string }
  | { readonly kind: "workspace"; readonly needle: string }
  | {
      readonly kind: "line";
      readonly line: number | undefined;
      readonly column: number | undefined;
    };

type MenuRow =
  | {
      readonly kind: "command";
      readonly key: string;
      readonly label: string;
      readonly group: string;
      readonly command: MenuCommand;
    }
  | {
      readonly kind: "file";
      readonly key: string;
      readonly path: string;
      readonly label: string;
      readonly detail: string | undefined;
    }
  | {
      readonly kind: "symbol";
      readonly key: string;
      readonly symbol: CommandSymbol;
      readonly label: string;
      readonly detail: string;
    }
  | {
      readonly kind: "workspace-symbol";
      readonly key: string;
      readonly symbol: WorkspaceSymbolItem;
      readonly label: string;
      readonly detail: string;
    }
  | {
      readonly kind: "line";
      readonly key: string;
      readonly line: number;
      readonly column: number | undefined;
      readonly label: string;
      readonly detail: string | undefined;
    };

const TABS = [
  {
    value: "commands",
    prefix: ">",
    label: "Commands",
    title: "Command Menu",
    placeholder: "Run a command…",
    shortcut: ["⌘", "K"],
  },
  {
    value: "files",
    prefix: "",
    label: "Files",
    title: "Go to File",
    placeholder: "Go to file…",
    shortcut: ["⌘", "P"],
  },
  {
    value: "symbols",
    prefix: "@",
    label: "Symbols",
    title: "Go to Symbol",
    placeholder: "Go to symbol…",
    shortcut: ["⌘", "⇧", "O"],
  },
  {
    value: "workspace",
    prefix: WORKSPACE_SYMBOL_PREFIX,
    label: "Folder Symbols",
    title: "Go to Symbol in Folder",
    placeholder: "Go to symbol in folder…",
    shortcut: ["⌘", "T"],
  },
  {
    value: "line",
    prefix: ":",
    label: "Go to Line",
    title: "Go to Line",
    placeholder: "Go to line (e.g. :42 or :42:10)…",
    shortcut: ["⌃", "G"],
  },
] as const satisfies readonly {
  readonly value: MenuMode["kind"];
  readonly prefix: string;
  readonly label: string;
  readonly title: string;
  readonly placeholder: string;
  readonly shortcut: readonly string[];
}[];

function parseMode(query: string): MenuMode {
  if (query.startsWith(">")) {
    return { kind: "commands", needle: query.slice(1).trim().toLocaleLowerCase() };
  }

  if (query.startsWith("@")) {
    return { kind: "symbols", needle: query.slice(1).trim().toLocaleLowerCase() };
  }

  if (query.startsWith(WORKSPACE_SYMBOL_PREFIX)) {
    return { kind: "workspace", needle: query.slice(WORKSPACE_SYMBOL_PREFIX.length).trim() };
  }

  if (query.startsWith(":")) {
    const match = /^:\s*(\d+)?(?:[:,]\s*(\d+))?/u.exec(query);

    return {
      kind: "line",
      line: match?.[1] === undefined ? undefined : Number(match[1]),
      column: match?.[2] === undefined ? undefined : Number(match[2]),
    };
  }

  return { kind: "files", needle: query.trim().toLocaleLowerCase() };
}

function fileRows(
  files: readonly string[],
  needle: string,
  recent: readonly string[],
): readonly MenuRow[] {
  let paths = searchPaths(files, needle, FILE_MATCH_LIMIT);

  if (needle === "") {
    const listed = new Set(files.filter((path) => recent.includes(path)));

    paths = [
      ...recent.filter((path) => listed.has(path)),
      ...paths.filter((path) => !listed.has(path)),
    ];
  }

  return paths.map((path): MenuRow => {
    const slash = path.lastIndexOf("/");

    return {
      kind: "file",
      key: `file:${path}`,
      path,
      label: slash < 0 ? path : path.slice(slash + 1),
      detail: slash > 0 ? path.slice(0, slash) : undefined,
    };
  });
}

function buildRows(input: {
  readonly mode: Exclude<MenuMode, { readonly kind: "files" }>;
  readonly commands: readonly MenuCommand[];
  readonly symbols: readonly CommandSymbol[];
  readonly workspaceSymbols: WorkspaceSymbolResults | undefined;
  readonly activeFileLineCount: number | undefined;
  readonly activePath: string | undefined;
}): readonly MenuRow[] {
  const { mode } = input;

  switch (mode.kind) {
    case "commands":
      return input.commands
        .flatMap((command) => {
          const score = mode.needle === "" ? 0 : fuzzyScore(command.label, mode.needle);

          return score === undefined ? [] : [{ command, score }];
        })
        .sort((left, right) => (mode.needle === "" ? 0 : right.score - left.score))
        .map(({ command }) => ({
          kind: "command",
          key: `command:${command.key}`,
          label: command.label,
          group: command.group,
          command,
        }));

    case "symbols":
      return input.symbols
        .flatMap((symbol, index) => {
          if (mode.needle === "") return [{ symbol, index, score: 0, matchedName: true }];
          const nameScore = fuzzyScore(symbol.name, mode.needle);
          const detailScore =
            symbol.detail === undefined ? undefined : fuzzyScore(symbol.detail, mode.needle);
          const score = nameScore ?? detailScore;

          return score === undefined
            ? []
            : [{ symbol, index, score, matchedName: nameScore !== undefined }];
        })
        .sort((left, right) =>
          mode.needle === ""
            ? left.index - right.index
            : Number(right.matchedName) - Number(left.matchedName) ||
              right.score - left.score ||
              left.index - right.index,
        )
        .map(({ symbol, index }) => ({
          kind: "symbol",
          key: `symbol:${String(index)}:${String(symbol.line)}:${symbol.name}`,
          symbol,
          label: symbol.name,
          detail:
            symbol.detail !== undefined && symbol.detail !== ""
              ? `${symbol.detail} \u00B7 line ${String(symbol.line)}`
              : `${symbol.kind} \u00B7 line ${String(symbol.line)}`,
        }));

    case "workspace":
      return (input.workspaceSymbols?.items ?? []).map((symbol) => ({
        kind: "workspace-symbol",
        key: `workspace:${symbol.path}:${String(symbol.line)}:${String(symbol.column)}:${symbol.name}`,
        symbol,
        label: symbol.name,
        detail:
          symbol.container === ""
            ? `${symbol.path}:${String(symbol.line)}`
            : `${symbol.container} \u00B7 ${symbol.path}:${String(symbol.line)}`,
      }));

    case "line": {
      if (mode.line === undefined || input.activePath === undefined) return [];
      const clampedLine =
        input.activeFileLineCount !== undefined && input.activeFileLineCount > 0
          ? Math.min(Math.max(mode.line, 1), input.activeFileLineCount)
          : Math.max(mode.line, 1);
      const column = mode.column === undefined ? undefined : Math.max(mode.column, 1);

      return [
        {
          kind: "line",
          key: `line:${String(clampedLine)}:${String(column ?? 0)}`,
          line: clampedLine,
          column,
          label:
            column === undefined
              ? `Go to line ${String(clampedLine)}`
              : `Go to line ${String(clampedLine)}, column ${String(column)}`,
          detail: input.activePath,
        },
      ];
    }

    default: {
      const exhaustive: never = mode;

      return exhaustive;
    }
  }
}

const NO_FILE_OPEN = "Open a file first";

function emptyMessage(
  mode: MenuMode,
  {
    symbols,
    symbolsUnavailable,
    activeFileLineCount,
    activePath,
    workspaceSymbols,
    filesLoading,
    filesFailure,
  }: Pick<
    CommandMenuProps,
    | "symbols"
    | "symbolsUnavailable"
    | "activeFileLineCount"
    | "activePath"
    | "workspaceSymbols"
    | "filesLoading"
    | "filesFailure"
  >,
): string {
  switch (mode.kind) {
    case "commands":
      return mode.needle === "" ? "No commands available" : `No commands match “${mode.needle}”`;
    case "files":
      if (filesFailure !== undefined) return `Couldn’t list the files: ${filesFailure}`;
      if (filesLoading) return "Loading files…";

      return mode.needle === "" ? "No files in this folder" : `No files match “${mode.needle}”`;
    case "symbols":
      if (activePath === undefined) return NO_FILE_OPEN;
      if (symbolsUnavailable !== undefined) return outlineNote(symbolsUnavailable);
      if (symbols === undefined) return "Loading symbols…";
      if (symbols.length === 0) return "No symbols in this file";

      return `No symbols match “${mode.needle}”`;
    case "workspace":
      if (mode.needle === "") return "Type the name of a symbol";
      if (workspaceSymbols?.error !== undefined) return workspaceSymbols.error;

      return workspaceSymbols?.loading === true || workspaceSymbols?.needle !== mode.needle
        ? "Searching…"
        : `No symbols in the folder match “${mode.needle}”`;
    case "line":
      if (activePath === undefined) return NO_FILE_OPEN;

      return activeFileLineCount !== undefined && activeFileLineCount > 0
        ? `Type a line number from 1 to ${String(activeFileLineCount)}`
        : "Type a line number (e.g. :42 or :42:10)";
    default: {
      const exhaustive: never = mode;

      return exhaustive;
    }
  }
}

export function CommandMenu({
  query,
  files,
  filesLoading,
  filesFailure,
  filesTruncated = false,
  recent = [],
  commands,
  symbols,
  symbolsUnavailable,
  workspaceSymbols,
  activeFileLineCount,
  activePath,
  onQueryChange,
  onClose,
  returnFocus,
  onOpenFile,
  onGoToLine,
  onOpenSymbol,
}: CommandMenuProps): ReactElement {
  const [last, setLast] = useState({ query: query ?? "", files, recent });
  const shown = query === undefined ? last : { query, files, recent };

  if (
    shown.query !== last.query ||
    shown.files !== last.files ||
    shown.recent.join("\0") !== last.recent.join("\0")
  ) {
    setLast(shown);
  }

  const mode = parseMode(shown.query);
  const activeTab = TABS.find((tab) => tab.value === mode.kind) ?? TABS[0];
  const rows =
    mode.kind === "files"
      ? fileRows(shown.files, mode.needle, shown.recent)
      : buildRows({
          mode,
          commands,
          symbols: symbols ?? [],
          workspaceSymbols,
          activeFileLineCount,
          activePath,
        });

  const recentRows = rows.filter((row) => row.kind === "file" && shown.recent.includes(row.path));

  const groups: readonly {
    readonly heading: string | undefined;
    readonly rows: readonly MenuRow[];
  }[] =
    mode.kind === "commands"
      ? [...Map.groupBy(rows, (row) => (row.kind === "command" ? row.group : ""))].map(
          ([heading, grouped]) => ({ heading, rows: grouped }),
        )
      : mode.kind === "files" && mode.needle === ""
        ? [
            { heading: "Recent", rows: recentRows },
            { heading: "All files", rows: rows.filter((row) => !recentRows.includes(row)) },
          ]
        : [{ heading: undefined, rows }];

  const note =
    mode.kind === "files" && filesTruncated
      ? "This folder has too many files to list. The ones in its deepest folders are left out."
      : mode.kind === "workspace"
        ? workspaceSymbols?.unsearched
        : undefined;

  const skipFinalFocus = useRef(false);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- a command can put another query in the menu instead of closing it
  useLayoutEffect(() => {
    if (query !== undefined) skipFinalFocus.current = false;
  }, [query]);

  const run = (action: () => void): void => {
    skipFinalFocus.current = true;
    onClose();
    action();
  };

  return (
    <Command.Root
      open={query !== undefined}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Command.Popup
        title={activeTab.title}
        items={rows.map((row) => row.key)}
        value={query ?? ""}
        onValueChange={onQueryChange}
        finalFocus={() => {
          const skip = skipFinalFocus.current;

          skipFinalFocus.current = false;

          return skip ? false : (returnFocus?.() ?? true);
        }}
      >
        <Command.Input
          aria-label={activeTab.placeholder.replace("…", "")}
          placeholder={activeTab.placeholder}
          trailing={<Kbd keys={[...activeTab.shortcut]} variant="plain" />}
          onKeyDown={(event) => {
            const input = event.currentTarget;

            if (
              event.key.length === 1 &&
              input.selectionEnd === 0 &&
              /^[:@>#]$/u.test(input.value)
            ) {
              input.setSelectionRange(1, 1);
            }
          }}
        />
        <Tabs.Root
          variant="plain"
          value={activeTab.value}
          xstyle={[paletteTabStyles.tabsBar, hairline.blockEnd]}
          onValueChange={(value) => {
            const next = TABS.find((tab) => tab.value === value);

            if (next !== undefined) onQueryChange(next.prefix);
          }}
        >
          <Tabs.List aria-label="Command menu mode" xstyle={paletteTabStyles.tabs}>
            {TABS.map((tab) => (
              <Tabs.Tab
                key={tab.value}
                value={tab.value}
                variant="bare"
                xstyle={[text.base, paletteTabStyles.tab]}
              >
                {tab.label}
              </Tabs.Tab>
            ))}
          </Tabs.List>
        </Tabs.Root>
        <Command.Empty>
          {emptyMessage(mode, {
            symbols,
            symbolsUnavailable,
            activeFileLineCount,
            activePath,
            workspaceSymbols,
            filesLoading,
            filesFailure,
          })}
        </Command.Empty>
        <Command.List aria-label={activeTab.label} xstyle={paletteTabStyles.list}>
          {groups
            .filter((group) => group.rows.length > 0)
            .map((group) => (
              <Command.Group key={group.heading ?? mode.kind} heading={group.heading}>
                {group.rows.map((row) => {
                  switch (row.kind) {
                    case "command":
                      return (
                        <Command.Item
                          key={row.key}
                          value={row.key}
                          leading={<Icon name={row.command.icon} size="md" />}
                          shortcut={row.command.keys}
                          onClick={() => run(row.command.run)}
                        >
                          {row.label}
                        </Command.Item>
                      );
                    case "file":
                      return (
                        <Command.Item
                          key={row.key}
                          value={row.key}
                          leading={<FileTypeIcon path={row.path} />}
                          meta={
                            row.detail === undefined ? undefined : <PathDetail path={row.detail} />
                          }
                          cut="meta"
                          onClick={(event) => run(() => onOpenFile(row.path, event.altKey))}
                        >
                          {row.label}
                        </Command.Item>
                      );
                    case "symbol":
                      return (
                        <Command.Item
                          key={row.key}
                          value={row.key}
                          leading={<SymbolKindGlyph kind={row.symbol.kind} />}
                          meta={row.detail}
                          onClick={() => run(() => onGoToLine?.(row.symbol.line))}
                        >
                          {row.label}
                        </Command.Item>
                      );
                    case "workspace-symbol":
                      return (
                        <Command.Item
                          key={row.key}
                          value={row.key}
                          leading={<SymbolKindGlyph kind={row.symbol.kind} />}
                          meta={<PathDetail path={row.detail} />}
                          cut="meta"
                          onClick={(event) => run(() => onOpenSymbol?.(row.symbol, event.altKey))}
                        >
                          {row.label}
                        </Command.Item>
                      );
                    case "line":
                      return (
                        <Command.Item
                          key={row.key}
                          value={row.key}
                          leading={<Icon name="chevron-right" size="md" />}
                          meta={row.detail}
                          onClick={() => run(() => onGoToLine?.(row.line, row.column))}
                        >
                          {row.label}
                        </Command.Item>
                      );
                    default: {
                      const exhaustive: never = row;

                      return exhaustive;
                    }
                  }
                })}
              </Command.Group>
            ))}
        </Command.List>
        {note !== undefined && (
          <p role="status" {...props(text.sm, styles.note, hairline.blockStart)}>
            {note}
          </p>
        )}
      </Command.Popup>
    </Command.Root>
  );
}

const styles = create({
  note: {
    margin: 0,
    paddingBlock: space.s1_5,
    paddingInline: space.s4,
    color: role.contentTertiary,
    textWrap: "pretty",
  },
});
