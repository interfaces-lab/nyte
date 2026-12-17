import { props } from "@stylexjs/stylex";
import { useRef, useState } from "react";
import type { ReactElement } from "react";
import { Command } from "@nyte-ai/ui/command";
import { Icon } from "@nyte-ai/ui/icon";
import { Button } from "@nyte-ai/ui/button";
import { FileTypeIcon, FileTypeIconSprite } from "@nyte-ai/ui/file-type-icon";
import { Loader } from "@nyte-ai/ui/loader";
import { srOnly } from "@nyte-ai/ui/styles/a11y.stylex";
import type { MentionFile } from "../feeds/use-folder-files.ts";
import { fuzzyScore } from "@nyte-ai/sdk/view";
import type { WorkbenchViewKey } from "../workbench/model.ts";
import { fileActions } from "./file-store.ts";
import type { FileTab } from "./file-store.ts";
import type { FolderListing } from "./folder-listing.ts";
import { characterAtColumn, lineAt, TAB_COLUMNS } from "./indentation.ts";
import type { OutlineSymbol } from "./outline.ts";
import { SymbolKindGlyph } from "@nyte-ai/ui/editor/symbol-kind";

const MATCH_LIMIT = 50;

type Mode =
  | { readonly kind: "files"; readonly needle: string }
  | {
      readonly kind: "line";
      readonly line: number | undefined;
      readonly column: number | undefined;
    }
  | { readonly kind: "symbol"; readonly needle: string };

type PaletteTarget =
  | { readonly kind: "file"; readonly file: MentionFile }
  | { readonly kind: "symbol"; readonly symbol: OutlineSymbol }
  | { readonly kind: "line"; readonly line: number; readonly column: number | undefined };

interface Row {
  readonly target: PaletteTarget;
  readonly key: string;
  readonly label: string;
  readonly detail?: string;
}

interface Shown {
  readonly query: string;
  readonly files: readonly MentionFile[] | undefined;
  readonly recent: readonly string[];
}

/**
 * The editor's palette: Go to File with the files opened lately first, the active file's symbols after `@`, and a
 * line after `:`. While closed it keeps what it last listed, so the folder's files changing costs it nothing.
 */
export function FilePalette({
  viewKey,
  query,
  files,
  recent,
  activeFile,
  activeContents,
  symbols,
  onQueryChange,
}: {
  readonly viewKey: WorkbenchViewKey;
  /** What the palette's input holds, undefined while the palette is closed. */
  readonly query: string | undefined;
  readonly files: FolderListing;
  /** Absolute paths, the one opened last first. */
  readonly recent: readonly string[];
  readonly activeFile: FileTab | undefined;
  readonly activeContents: string | undefined;
  readonly symbols: readonly OutlineSymbol[];
  readonly onQueryChange: (query: string | undefined) => void;
}): ReactElement {
  const [shown, setShown] = useState<Shown>({ query: query ?? "", files: files.data, recent });
  const skipFinalFocus = useRef(false);

  if (
    query !== undefined &&
    (query !== shown.query || files.data !== shown.files || recent !== shown.recent)
  ) {
    setShown({ query, files: files.data, recent });
  }

  const mode = paletteMode(shown.query);
  const lineCount = mode.kind === "line" ? activeContents?.split("\n").length : undefined;

  const rows =
    mode.kind === "files"
      ? fileRows(shown.files, mode.needle, shown.recent)
      : mode.kind === "symbol"
        ? symbolRows(symbols, mode.needle)
        : lineRows(mode, lineCount);

  const recentPaths = new Set(shown.recent);

  const groups =
    mode.kind === "files" && mode.needle === ""
      ? [
          { heading: "Recent", rows: rows.filter((row) => recentPaths.has(row.key)) },
          { heading: "All files", rows: rows.filter((row) => !recentPaths.has(row.key)) },
        ]
      : [{ heading: undefined, rows }];

  const choose = (target: PaletteTarget): void => {
    skipFinalFocus.current = true;
    onQueryChange(undefined);

    if (target.kind === "file") {
      fileActions.open(viewKey, target.file);

      return;
    }

    if (activeFile === undefined) return;
    const line = target.kind === "line" ? target.line : target.symbol.line;
    const column = target.kind === "line" ? target.column : undefined;

    fileActions.open(viewKey, {
      path: activeFile.path,
      target: {
        kind: "position",
        line,
        column:
          column === undefined || activeContents === undefined
            ? column
            : characterAtColumn(lineAt(activeContents, line - 1), column - 1, TAB_COLUMNS) + 1,
      },
    });
  };

  return (
    <Command.Root
      open={query !== undefined}
      onOpenChange={(open) => {
        if (!open) onQueryChange(undefined);
      }}
    >
      <Command.Popup
        title="Go to file"
        items={rows.map((row) => row.key)}
        value={shown.query}
        onValueChange={onQueryChange}
        finalFocus={() => {
          const skip = skipFinalFocus.current;

          skipFinalFocus.current = false;

          return !skip;
        }}
      >
        <FileTypeIconSprite />
        <Command.Input
          aria-label="Go to file"
          placeholder="Go to file, :line or @symbol"
          onKeyDown={(event) => {
            const input = event.currentTarget;

            if (event.key.length === 1 && input.selectionEnd === 0 && /^[:@]$/u.test(input.value)) {
              input.setSelectionRange(1, 1);
            }
          }}
        />
        <div role="status" {...props(srOnly)}>
          {`${String(rows.length)} ${rows.length === 1 ? "result" : "results"}`}
        </div>
        <Command.List aria-label={mode.kind === "symbol" ? "Symbols" : "Files"}>
          <Command.Empty>
            {mode.kind === "files" && files.error !== null ? (
              <p>Could not load files.</p>
            ) : mode.kind === "files" && shown.files === undefined ? (
              <div>
                <Loader />
                <p>Loading files…</p>
              </div>
            ) : (
              <div>
                <p>
                  {emptyMessage(
                    mode,
                    activeContents === undefined ? undefined : { lineCount, symbols },
                  )}
                </p>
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
                      row.target.kind === "file" ? (
                        <FileTypeIcon path={row.target.file.displayPath} />
                      ) : row.target.kind === "symbol" ? (
                        <SymbolKindGlyph kind={row.target.symbol.kind} />
                      ) : (
                        <Icon name="chevron-right" size="md" />
                      )
                    }
                    meta={row.detail}
                    onClick={() => choose(row.target)}
                  >
                    {row.label}
                  </Command.Item>
                ))}
              </Command.Group>
            ))}
        </Command.List>
      </Command.Popup>
    </Command.Root>
  );
}

function paletteMode(query: string): Mode {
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

const lastFileRows = new WeakMap<
  readonly MentionFile[],
  { readonly needle: string; readonly recent: readonly string[]; readonly rows: readonly Row[] }
>();

function fileRows(
  files: readonly MentionFile[] | undefined,
  needle: string,
  recent: readonly string[],
): readonly Row[] {
  if (files === undefined) return [];
  const last = lastFileRows.get(files);

  if (last?.needle === needle && last.recent === recent) return last.rows;
  let matches: readonly MentionFile[];

  if (needle === "") {
    const wanted = new Set(recent);
    const listed = new Map(
      files
        .values()
        .filter((file) => file.kind === "file" && wanted.has(file.path))
        .map((file) => [file.path, file]),
    );

    matches = [
      ...recent.flatMap((path) => listed.get(path) ?? []),
      ...alphabeticalFiles(files)
        .values()
        .filter((file) => !listed.has(file.path))
        .take(MATCH_LIMIT),
    ];
  } else {
    matches = files
      .filter((file) => file.kind === "file")
      .flatMap((file) => {
        const name = file.displayPath.slice(file.displayPath.lastIndexOf("/") + 1);
        const filename = fuzzyScore(name, needle);
        const score = filename ?? fuzzyScore(file.displayPath, needle);

        return score === undefined ? [] : [{ file, score, filename: filename !== undefined }];
      })
      .sort(
        (left, right) => Number(right.filename) - Number(left.filename) || right.score - left.score,
      )
      .slice(0, MATCH_LIMIT)
      .map((match) => match.file);
  }

  const rows = matches.map((file): Row => {
    const slash = file.displayPath.lastIndexOf("/");

    return {
      target: { kind: "file", file },
      key: file.path,
      label: file.displayPath.slice(slash + 1),
      detail: slash > 0 ? file.displayPath.slice(0, slash) : undefined,
    };
  });

  lastFileRows.set(files, { needle, recent, rows });

  return rows;
}

function symbolRows(symbols: readonly OutlineSymbol[], needle: string): readonly Row[] {
  return symbols
    .flatMap((symbol) => {
      const score = fuzzyScore(symbol.name, needle);

      return score === undefined ? [] : [{ symbol, score }];
    })
    .sort((left, right) => right.score - left.score)
    .map(({ symbol }) => ({
      target: { kind: "symbol", symbol },
      key: `symbol:${String(symbol.line)}:${symbol.name}`,
      label: symbol.name,
      detail: `${symbol.kind} \u00B7 line ${String(symbol.line)}`,
    }));
}

function lineRows(
  mode: Extract<Mode, { readonly kind: "line" }>,
  lineCount: number | undefined,
): readonly Row[] {
  if (lineCount === undefined || mode.line === undefined) return [];
  const line = Math.min(Math.max(mode.line, 1), lineCount);

  return [
    {
      target: { kind: "line", line, column: mode.column },
      key: `line:${String(line)}`,
      label:
        mode.column === undefined
          ? `Go to line ${String(line)}`
          : `Go to line ${String(line)}, column ${String(mode.column)}`,
    },
  ];
}

function emptyMessage(
  mode: Mode,
  active:
    | { readonly lineCount: number | undefined; readonly symbols: readonly OutlineSymbol[] }
    | undefined,
): string {
  switch (mode.kind) {
    case "files":
      return mode.needle === "" ? "No files in this folder" : `No files match "${mode.needle}"`;
    case "line":
      return active === undefined
        ? "Open a file to go to a line"
        : `Type a line number from 1 to ${String(active.lineCount)}`;
    case "symbol":
      if (active === undefined) return "Open a file to go to a symbol";

      return active.symbols.length === 0 ? "No symbols in this file" : "No symbols match";
    default: {
      const exhaustive: never = mode;

      return exhaustive;
    }
  }
}
