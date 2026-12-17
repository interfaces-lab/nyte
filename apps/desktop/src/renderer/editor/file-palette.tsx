import { props } from "@stylexjs/stylex";
import { useRef } from "react";
import type { ReactElement } from "react";
import { Command } from "@nyte-ai/ui/command";
import { Icon } from "@nyte-ai/ui/icon";
import type { IconName } from "@nyte-ai/ui/icon";
import { Kbd } from "@nyte-ai/ui/kbd";
import { Tabs } from "@nyte-ai/ui/tabs";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { paletteTabStyles } from "./palette-tabs.stylex.ts";
import { Button } from "@nyte-ai/ui/button";
import { FileTypeIcon, FileTypeIconSprite } from "@nyte-ai/ui/file-type-icon";
import { Loader } from "@nyte-ai/ui/loader";
import { srOnly } from "@nyte-ai/ui/styles/a11y.stylex";
import type { MentionFile } from "../feeds/use-folder-files.ts";
import { fuzzyScore } from "@nyte-ai/sdk/view";
import type { OutlineSymbol } from "./outline.ts";
import { SymbolKindGlyph } from "@nyte-ai/ui/editor/symbol-kind";

const MATCH_LIMIT = 50;

type Mode =
  | { readonly kind: "commands"; readonly needle: string }
  | { readonly kind: "files"; readonly needle: string }
  | {
      readonly kind: "line";
      readonly line: number | undefined;
      readonly column: number | undefined;
    }
  | { readonly kind: "symbol"; readonly needle: string };

type PaletteTarget =
  | { readonly kind: "command"; readonly command: PaletteCommand }
  | { readonly kind: "file"; readonly file: MentionFile }
  | { readonly kind: "symbol"; readonly symbol: OutlineSymbol }
  | { readonly kind: "line" };

interface Row {
  readonly target: PaletteTarget;
  readonly key: string;
  readonly label: string;
  readonly detail?: string;
  readonly run: () => void;
}

/** A command the palette's Commands tab runs. */
export interface PaletteCommand {
  readonly key: string;
  readonly label: string;
  readonly icon: IconName;
  readonly keys: readonly string[];
  readonly group: string;
  readonly run: () => void;
}

const TABS = [
  { value: "commands", prefix: ">", label: "Commands", placeholder: "Run a command…" },
  { value: "files", prefix: "", label: "Files", placeholder: "Go to file…" },
  { value: "symbol", prefix: "@", label: "Symbols", placeholder: "Go to symbol…" },
  { value: "line", prefix: ":", label: "Go to Line", placeholder: "Go to line…" },
] as const satisfies readonly {
  readonly value: Mode["kind"];
  readonly prefix: string;
  readonly label: string;
  readonly placeholder: string;
}[];

export interface PaletteFile {
  readonly path: string;
  readonly contents: string;
  readonly symbols: readonly OutlineSymbol[];
}

export function FilePalette({
  query,
  files,
  recent,
  filesError,
  onRetryFiles,
  active,
  onQueryChange,
  onClose,
  onOpenFile,
  onGoTo,
  commands,
  shortcut,
}: {
  readonly query: string | undefined;
  readonly files: readonly MentionFile[] | undefined;
  readonly recent: readonly MentionFile[];
  readonly filesError: Error | null;
  /** Reads the files again; without it the palette only says they couldn't be loaded. */
  readonly onRetryFiles?: () => void;
  readonly active: PaletteFile | undefined;
  readonly onQueryChange: (query: string) => void;
  readonly onClose: () => void;
  readonly onOpenFile: (file: MentionFile) => void;
  readonly onGoTo: (line: number, column: number | undefined) => void;
  /** The Commands tab's rows. Undefined leaves the palette to files, symbols and lines, with no tabs. */
  readonly commands?: readonly PaletteCommand[];
  /** The keys that open the palette on Commands, shown in its input. */
  readonly shortcut?: readonly string[];
}): ReactElement {
  const mode = paletteMode(query ?? "", commands !== undefined);
  const tab = TABS.find((entry) => entry.value === mode.kind) ?? TABS[1];

  const skipFinalFocus = useRef(false);

  const run = (action: () => void): void => {
    skipFinalFocus.current = true;
    onClose();
    action();
  };

  const rows = paletteRows(mode, {
    files,
    recent,
    active,
    commands: commands ?? [],
    onOpenFile,
    onGoTo,
  });

  const recentPaths = new Set(recent.map((file) => file.path));

  const groups =
    mode.kind === "files" && mode.needle === ""
      ? [
          { heading: "Recent", rows: rows.filter((row) => recentPaths.has(row.key)) },
          { heading: "All files", rows: rows.filter((row) => !recentPaths.has(row.key)) },
        ]
      : mode.kind === "commands"
        ? [
            ...Map.groupBy(rows, (row) =>
              row.target.kind === "command" ? row.target.command.group : "",
            ),
          ].map(([heading, grouped]) => ({ heading, rows: grouped }))
        : [{ heading: undefined, rows }];

  return (
    <Command.Root
      open={query !== undefined}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Command.Popup
        title={commands === undefined ? "Go to file" : "Command palette"}
        items={rows.map((row) => row.key)}
        value={query ?? ""}
        onValueChange={onQueryChange}
        finalFocus={() => {
          const skip = skipFinalFocus.current;

          skipFinalFocus.current = false;

          return !skip;
        }}
      >
        <FileTypeIconSprite />
        <Command.Input
          aria-label={commands === undefined ? "Go to file" : tab.placeholder.replace("…", "")}
          placeholder={commands === undefined ? "Go to file, :line or @symbol" : tab.placeholder}
          trailing={
            shortcut === undefined ? undefined : <Kbd keys={[...shortcut]} variant="plain" />
          }
          onKeyDown={(event) => {
            const input = event.currentTarget;

            if (
              event.key.length === 1 &&
              input.selectionEnd === 0 &&
              /^[:@>]$/u.test(input.value)
            ) {
              input.setSelectionRange(1, 1);
            }
          }}
        />
        {commands !== undefined && (
          <Tabs.Root
            variant="plain"
            value={tab.value}
            xstyle={[paletteTabStyles.tabsBar, hairline.blockEnd]}
            onValueChange={(value) => {
              const next = TABS.find((entry) => entry.value === value);

              if (next !== undefined) onQueryChange(next.prefix);
            }}
          >
            <Tabs.List aria-label="Palette categories" xstyle={paletteTabStyles.tabs}>
              {TABS.map((entry) => (
                <Tabs.Tab
                  key={entry.value}
                  value={entry.value}
                  variant="bare"
                  xstyle={[text.base, paletteTabStyles.tab]}
                >
                  {entry.label}
                </Tabs.Tab>
              ))}
            </Tabs.List>
          </Tabs.Root>
        )}
        <div role="status" {...props(srOnly)}>
          {`${String(rows.length)} ${rows.length === 1 ? "result" : "results"}`}
        </div>
        <Command.List
          aria-label={
            commands !== undefined ? tab.label : mode.kind === "symbol" ? "Symbols" : "Files"
          }
          xstyle={commands === undefined ? undefined : paletteTabStyles.list}
        >
          <Command.Empty>
            {mode.kind === "files" && filesError !== null ? (
              <div>
                <p>Could not load files.</p>
                {onRetryFiles !== undefined && <Button onClick={onRetryFiles}>Retry</Button>}
              </div>
            ) : mode.kind === "files" && files === undefined ? (
              <div>
                <Loader />
                <p>Loading files…</p>
              </div>
            ) : (
              <div>
                <p>{emptyMessage(mode, active)}</p>
                {mode.kind === "files" && mode.needle !== "" && (
                  <Button onClick={() => onQueryChange("")}>Clear Search</Button>
                )}
              </div>
            )}
          </Command.Empty>
          {groups
            .filter((group) => group.rows.length > 0)
            .map((group) => (
              <Command.Group key={group.heading ?? "matches"} heading={group.heading}>
                {group.rows.map((row) => (
                  <Command.Item
                    key={row.key}
                    value={row.key}
                    leading={
                      row.target.kind === "command" ? (
                        <Icon name={row.target.command.icon} size="md" />
                      ) : row.target.kind === "file" ? (
                        <FileTypeIcon path={row.target.file.displayPath} />
                      ) : row.target.kind === "symbol" ? (
                        <SymbolKindGlyph kind={row.target.symbol.kind} />
                      ) : (
                        <Icon name="chevron-right" size="md" />
                      )
                    }
                    meta={row.detail}
                    shortcut={row.target.kind === "command" ? row.target.command.keys : undefined}
                    onClick={() => run(row.run)}
                  >
                    {row.label}
                  </Command.Item>
                ))}
              </Command.Group>
            ))}
        </Command.List>
        {commands !== undefined && <Command.Footer />}
      </Command.Popup>
    </Command.Root>
  );
}

function paletteMode(query: string, commands: boolean): Mode {
  if (commands && query.startsWith(">")) {
    return { kind: "commands", needle: query.slice(1).trim().toLocaleLowerCase() };
  }

  if (query.startsWith(":")) {
    const match = /^:\s*(\d+)?(?:[:,]\s*(\d+))?/u.exec(query);

    return {
      kind: "line",
      line: match?.[1] === undefined ? undefined : Number(match[1]),
      column: match?.[2] === undefined ? undefined : Number(match[2]),
    };
  }

  if (query.startsWith("@")) {
    return { kind: "symbol", needle: query.slice(1).trim().toLocaleLowerCase() };
  }

  return { kind: "files", needle: query.trim().toLocaleLowerCase() };
}

const alphabeticalOrders = new WeakMap<readonly MentionFile[], readonly MentionFile[]>();

function alphabeticalFiles(files: readonly MentionFile[]): readonly MentionFile[] {
  const held = alphabeticalOrders.get(files);

  if (held !== undefined) return held;

  const sorted = files
    .filter((file) => file.kind === "file")
    .toSorted((left, right) => left.displayPath.localeCompare(right.displayPath));

  alphabeticalOrders.set(files, sorted);

  return sorted;
}

function paletteRows(
  mode: Mode,
  input: {
    readonly files: readonly MentionFile[] | undefined;
    readonly recent: readonly MentionFile[];
    readonly active: PaletteFile | undefined;
    readonly commands: readonly PaletteCommand[];
    readonly onOpenFile: (file: MentionFile) => void;
    readonly onGoTo: (line: number, column: number | undefined) => void;
  },
): readonly Row[] {
  switch (mode.kind) {
    case "commands":
      return input.commands
        .flatMap((command) => {
          const score = mode.needle === "" ? 0 : fuzzyScore(command.label, mode.needle);

          return score === undefined ? [] : [{ command, score }];
        })
        .sort((left, right) => (mode.needle === "" ? 0 : right.score - left.score))
        .map(({ command }) => ({
          target: { kind: "command", command },
          key: `command:${command.key}`,
          label: command.label,
          run: command.run,
        }));
    case "files": {
      const recentPaths = new Set(input.recent.map((file) => file.path));

      const matches =
        mode.needle === ""
          ? [
              ...input.recent.filter((file) => file.kind === "file"),
              ...alphabeticalFiles(input.files ?? [])
                .slice(0, MATCH_LIMIT + recentPaths.size)
                .filter((file) => !recentPaths.has(file.path))
                .slice(0, MATCH_LIMIT),
            ]
          : (input.files ?? [])
              .filter((file) => file.kind === "file")
              .flatMap((file) => {
                const name = file.displayPath.slice(file.displayPath.lastIndexOf("/") + 1);
                const filename = fuzzyScore(name, mode.needle);
                const score = filename ?? fuzzyScore(file.displayPath, mode.needle);

                return score === undefined
                  ? []
                  : [{ file, score, filename: filename !== undefined }];
              })
              .sort(
                (left, right) =>
                  Number(right.filename) - Number(left.filename) || right.score - left.score,
              )
              .slice(0, MATCH_LIMIT)
              .map((match) => match.file);

      return matches.map((file) => {
        const slash = file.displayPath.lastIndexOf("/");

        return {
          target: { kind: "file", file },
          key: file.path,
          label: file.displayPath.slice(slash + 1),
          detail: slash > 0 ? file.displayPath.slice(0, slash) : undefined,
          run: () => input.onOpenFile(file),
        };
      });
    }

    case "line": {
      const active = input.active;
      const line = mode.line;

      if (active === undefined || line === undefined) return [];
      const target = Math.min(Math.max(line, 1), active.contents.split("\n").length);

      return [
        {
          target: { kind: "line" },
          key: `line:${String(target)}`,
          label:
            mode.column === undefined
              ? `Go to line ${String(target)}`
              : `Go to line ${String(target)}, column ${String(mode.column)}`,
          run: () => input.onGoTo(target, mode.column),
        },
      ];
    }

    case "symbol":
      return (input.active?.symbols ?? [])
        .flatMap((symbol) => {
          const score = fuzzyScore(symbol.name, mode.needle);

          return score === undefined ? [] : [{ symbol, score }];
        })
        .sort((left, right) => right.score - left.score)
        .map((match) => ({
          target: { kind: "symbol", symbol: match.symbol },
          key: `symbol:${String(match.symbol.line)}:${match.symbol.name}`,
          label: match.symbol.name,
          detail: `${match.symbol.kind} \u00B7 line ${String(match.symbol.line)}`,
          run: () => input.onGoTo(match.symbol.line, undefined),
        }));
    default: {
      const exhaustive: never = mode;

      return exhaustive;
    }
  }
}

function emptyMessage(mode: Mode, active: PaletteFile | undefined): string {
  switch (mode.kind) {
    case "commands":
      return mode.needle === "" ? "No commands" : `No commands match "${mode.needle}"`;
    case "files":
      return mode.needle === "" ? "No files in this folder" : `No files match "${mode.needle}"`;
    case "line":
      return active === undefined
        ? "Open a file to go to a line"
        : `Type a line number from 1 to ${String(active.contents.split("\n").length)}`;
    case "symbol":
      if (active === undefined) return "Open a file to go to a symbol";

      return active.symbols.length === 0 ? "No symbols in this file" : "No symbols match";
    default: {
      const exhaustive: never = mode;

      return exhaustive;
    }
  }
}
