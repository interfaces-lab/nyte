import { glyph, input, media, radius, row, space, target } from "@nyte-ai/ui/styles/schema.stylex";
import { create, props } from "@stylexjs/stylex";
import { useEffect, useId, useState } from "react";
import type { ReactElement } from "react";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { WorkspaceFound } from "@nyte-ai/sdk/server";
import { Icon } from "@nyte-ai/ui/icon";
import { Input, InputGroup } from "@nyte-ai/ui/input";
import { Button } from "@nyte-ai/ui/button";
import { Row } from "@nyte-ai/ui/row";
import { intent } from "@nyte-ai/ui/surface-theme";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { motion, role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { SearchOptions } from "./find-widget.tsx";
import { workbench } from "./tokens.stylex.ts";
import { useWorkbenchWorkspace } from "./workbench-workspace.tsx";
import { errorMessage } from "../../shared/error-message.ts";

const DEBOUNCE_MS = 250;

interface SearchInput {
  readonly query: string;
  readonly caseSensitive: boolean;
  readonly wholeWord: boolean;
  readonly regex: boolean;
  readonly include: readonly string[];
  readonly exclude: readonly string[];
}

type Searched =
  | { readonly kind: "searching"; readonly files: readonly WorkspaceFound[] }
  | {
      readonly kind: "done";
      readonly files: readonly WorkspaceFound[];
      readonly truncated: boolean;
    }
  | { readonly kind: "failed"; readonly message: string };

function useWorkspaceSearch(
  connection: Connection | undefined,
  folder: string | undefined,
  input: SearchInput | undefined,
): { readonly key: string; readonly searched: Searched } | undefined {
  const key =
    input === undefined || folder === undefined ? undefined : JSON.stringify([folder, input]);
  const [held, setHeld] = useState<{ readonly key: string; readonly searched: Searched }>();

  // oxlint-disable-next-line nyte-code/no-direct-effect -- runs the server's search for the settled query and stops it for the next
  useEffect(() => {
    if (
      key === undefined ||
      input === undefined ||
      folder === undefined ||
      connection === undefined
    ) {
      return undefined;
    }
    const stop = new AbortController();
    const files: WorkspaceFound[] = [];

    void (async () => {
      const events = connection
        .watch(
          "files.search",
          {
            folder,
            query: input.query,
            regex: input.regex,
            case_sensitive: input.caseSensitive,
            whole_word: input.wholeWord,
            include: [...input.include],
            exclude: [...input.exclude],
          },
          { signal: stop.signal },
        )
        [Symbol.asyncIterator]();

      for (let next = await events.next(); ; next = await events.next()) {
        if (stop.signal.aborted) return;

        if (next.done === true) {
          setHeld({
            key,
            searched: { kind: "done", files, truncated: next.value?.truncated === true },
          });

          return;
        }
        files.push(next.value);
        setHeld({ key, searched: { kind: "searching", files: [...files] } });
      }
    })().catch((cause: unknown) => {
      if (stop.signal.aborted) return;
      setHeld({
        key,
        searched: {
          kind: "failed",
          message: errorMessage(cause),
        },
      });
    });

    return () => stop.abort();
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- the key names the input
  }, [connection, key]);

  return held?.key === key ? held : undefined;
}

function useSettled<Value>(value: Value, delay: number): Value {
  const [settled, setSettled] = useState(value);
  const changed = JSON.stringify(value) !== JSON.stringify(settled);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- waits for typing to pause before searching
  useEffect(() => {
    if (!changed) return undefined;
    const timer = setTimeout(() => setSettled(value), delay);

    return () => clearTimeout(timer);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- restarts the wait on each change
  }, [JSON.stringify(value), delay]);

  return settled;
}

interface SearchMatch {
  readonly line: number;
  readonly column: number;
  readonly length: number;
  readonly snippet: string;
}

interface SearchFile {
  readonly path: string;
  readonly displayPath: string;
  readonly matches: readonly SearchMatch[];
}

interface SearchResult {
  readonly matchCount: number;
  readonly truncated: boolean;
  readonly files: readonly SearchFile[];
}

type SearchLocation = Pick<SearchFile, "path" | "displayPath"> &
  Pick<SearchMatch, "line" | "column" | "length">;

interface WorkspaceSearchProps {
  readonly onOpen: (location: SearchLocation) => void;
  readonly active?: boolean;
}

type SearchState =
  | { readonly kind: "idle" }
  | { readonly kind: "loading" }
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "ready"; readonly result: SearchResult };

function searchResult(
  root: string,
  found: { readonly files: readonly WorkspaceFound[]; readonly truncated: boolean },
): SearchResult {
  return {
    matchCount: found.files.reduce((sum, file) => sum + file.matches.length, 0),
    truncated: found.truncated,
    files: found.files.map((file) => ({
      path: `${root.replace(/\/$/u, "")}/${file.path}`,
      displayPath: file.path,
      matches: file.matches.map(({ line, column, length, text }) => ({
        line,
        column,
        length,
        snippet: text,
      })),
    })),
  };
}

const styles = create({
  panel: {
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minWidth: 0,
    minHeight: 0,
    fontFamily: type.fontSans,
    color: role.contentPrimary,
  },
  controls: {
    display: "flex",
    flexDirection: "column",
    gap: space.s1,
    padding: space.s2,
    flexShrink: 0,
  },
  toolbar: { display: "flex", alignItems: "center", gap: space.s2, minWidth: 0 },
  searchField: {
    "--_search-options-opacity": {
      default: "0",
      ":hover": { [media.hover]: "1" },
      ":focus-within": "1",
    },
    "--_search-options-events": {
      default: "none",
      ":hover": { [media.hover]: "auto" },
      ":focus-within": "auto",
    },
    "--_search-options-space": {
      default: "0px",
      ":hover": { [media.hover]: `calc(3 * ${target.min} + 2px)` },
      ":focus-within": `calc(3 * ${target.min} + 2px)`,
    },
    position: "relative",
    paddingInlineEnd: `calc(${input.paddingEndMd} + var(--_search-options-space))`,
  },
  populated: {
    "--_search-options-opacity": "1",
    "--_search-options-events": "auto",
    "--_search-options-space": `calc(3 * ${target.min} + 2px)`,
  },
  searchIcon: {
    display: "inline-flex",
    alignItems: "center",
    height: glyph.lg,
    marginTop: `calc(${space.px} * -1)`,
  },
  field: { flex: 1 },
  toggles: {
    position: "absolute",
    insetBlock: 0,
    insetInlineEnd: space.s1,
    display: "flex",
    alignItems: "center",
    gap: space.px,
    opacity: "var(--_search-options-opacity)",
    pointerEvents: "var(--_search-options-events)",
    transitionProperty: "opacity",
    transitionDuration: motion.durationFast,
    transitionTimingFunction: motion.easeOut,
  },
  filters: { display: "flex", flexDirection: "column", gap: space.s1 },
  results: { flex: 1, minWidth: 0, minHeight: 0, overflow: "auto", paddingBottom: space.s2 },
  status: {
    margin: 0,
    paddingBlock: space.s1_5,
    paddingInline: space.s2,
    color: role.contentSecondary,
  },
  error: { color: role.contentSecondary, overflowWrap: "anywhere" },
  group: { margin: 0, padding: 0, listStyleType: "none" },
  fileHeading: {
    display: "flex",
    alignItems: "center",
    gap: space.s1_5,
    margin: 0,
    minHeight: workbench.headingHeight,
    paddingInline: space.s2,
    color: role.contentSecondary,
    fontSize: type.fontBase,
    lineHeight: type.leadingBase,
    fontWeight: type.weightRegular,
  },
  path: { minWidth: 0 },
  count: {
    display: "inline-flex",
    alignItems: "center",
    flexShrink: 0,
    height: type.leadingXs,
    paddingInline: space.s1,
    borderRadius: radius.pill,
    backgroundColor: role.bgMutedTranslucent,
    fontVariantNumeric: "tabular-nums",
    color: role.contentSecondary,
  },
  result: {
    display: "flex",
    alignItems: "baseline",
    gap: space.s2,
    minHeight: row.heightMd,
    width: "100%",
    paddingBlock: space.s0_5,
    paddingInlineStart: space.s8,
    paddingInlineEnd: space.s2,
    marginBlockEnd: space.s0_5,
    borderRadius: radius.indicator,
    backgroundColor: {
      default: "transparent",
      ":hover": { [media.hover]: role.fillTertiary },
    },
    color: role.contentSecondary,
  },
  snippet: {
    display: "flex",
    flex: 1,
    minWidth: 0,
    whiteSpace: "pre",
    fontFamily: type.fontSans,
    fontSize: "inherit",
  },
  prefix: { maxWidth: "35%", overflow: "hidden", textOverflow: "ellipsis" },
  suffix: { minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" },
  match: {
    flexShrink: 0,
    maxWidth: "65%",
    overflow: "hidden",
    textOverflow: "ellipsis",
    backgroundColor: role.fillSecondary,
    color: role.contentPrimary,
    borderRadius: 2,
  },
  zeroMatch: { display: "inline-block", width: 2, backgroundColor: role.bgInteractiveStrong },
});

export function WorkspaceSearch({ onOpen, active = true }: WorkspaceSearchProps): ReactElement {
  const filtersId = useId();
  const [query, setQuery] = useState("");
  const [options, setOptions] = useState({ caseSensitive: false, wholeWord: false, regex: false });
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [include, setInclude] = useState("");
  const [exclude, setExclude] = useState("");

  const patterns = (value: string): string[] =>
    value
      .split(";")
      .map((pattern) => pattern.trim())
      .filter(Boolean);

  const input: SearchInput = {
    query,
    ...options,
    include: patterns(include),
    exclude: patterns(exclude),
  };

  const debouncedInput = useSettled(input, DEBOUNCE_MS);
  const waiting = JSON.stringify(input) !== JSON.stringify(debouncedInput);

  const browsed = useWorkbenchWorkspace();
  const workspace = browsed.kind === "ready" ? browsed.workspace : undefined;

  const search = useWorkspaceSearch(
    browsed.kind === "ready" ? browsed.connection : undefined,
    workspace?.path,
    !active || query === "" || waiting ? undefined : debouncedInput,
  );

  const root = workspace?.path ?? "";
  const searched = search?.searched;

  const state: SearchState =
    query === ""
      ? { kind: "idle" }
      : waiting || searched === undefined
        ? { kind: "loading" }
        : searched.kind === "failed"
          ? { kind: "error", message: searched.message }
          : searched.kind === "searching" && searched.files.length === 0
            ? { kind: "loading" }
            : {
                kind: "ready",
                result: searchResult(root, {
                  files: searched.files,
                  truncated: searched.kind === "done" && searched.truncated,
                }),
              };

  return (
    <section aria-label="Workspace search" {...props(text.base, styles.panel)}>
      <div {...props(styles.controls)}>
        <div {...props(styles.toolbar)}>
          <InputGroup xstyle={[styles.field, styles.searchField, query !== "" && styles.populated]}>
            <span {...props(styles.searchIcon)}>
              <Icon name="search" size="xs" />
            </span>
            <Input
              type="text"
              aria-label="Search workspace"
              placeholder="Search"
              autoComplete="off"
              spellCheck={false}
              value={query}
              onValueChange={setQuery}
            />
            <SearchOptions values={options} onChange={setOptions} xstyle={styles.toggles} />
          </InputGroup>
          <Button
            iconOnly
            icon="filters"
            aria-label="Search filters"
            aria-expanded={filtersOpen}
            aria-controls={filtersId}
            onClick={() => setFiltersOpen((current) => !current)}
          />
        </div>
        <div id={filtersId} hidden={!filtersOpen}>
          <div {...props(styles.filters)}>
            <Input
              type="text"
              aria-label="Files to include"
              placeholder="Files to include"
              title="Glob patterns separated by semicolons, for example src/**; lib/**"
              value={include}
              spellCheck={false}
              onValueChange={setInclude}
            />
            <Input
              type="text"
              aria-label="Files to exclude"
              placeholder="Files to exclude"
              title="Glob patterns separated by semicolons, for example **/*.test.*"
              value={exclude}
              spellCheck={false}
              onValueChange={setExclude}
            />
          </div>
        </div>
      </div>
      <WorkspaceSearchResults state={state} onOpen={onOpen} />
    </section>
  );
}

function WorkspaceSearchResults({
  state,
  onOpen,
}: {
  readonly state: SearchState;
  readonly onOpen: WorkspaceSearchProps["onOpen"];
}): ReactElement {
  if (state.kind === "idle") return <div {...props(styles.results)} />;

  if (state.kind !== "ready") {
    return (
      <div {...props(styles.results)}>
        <p
          role={state.kind === "error" ? "alert" : "status"}
          {...props(
            state.kind === "error" && intent.danger,
            styles.status,
            state.kind === "error" && styles.error,
          )}
        >
          {state.kind === "loading" ? "Searching…" : state.message}
        </p>
      </div>
    );
  }

  const result = state.result;

  return (
    <div aria-label="Search results" {...props(styles.results)}>
      <div role="status" {...props(styles.status)}>
        {result.matchCount === 0
          ? result.truncated
            ? "No matches found before the search limit."
            : "No matches found."
          : `${String(result.matchCount)} ${result.matchCount === 1 ? "match" : "matches"} in ${String(result.files.length)} ${result.files.length === 1 ? "file" : "files"}.`}
        {result.truncated && " Search limit reached. Narrow your query or filters."}
      </div>
      {result.files.map((file) => (
        <section key={file.path} aria-label={file.displayPath}>
          <h3 {...props(styles.fileHeading)}>
            <Icon name="file" size="md" />
            <span title={file.displayPath} {...props(truncate, styles.path)}>
              {file.displayPath}
            </span>
            <span {...props(text.xs, styles.count)}>{file.matches.length}</span>
          </h3>
          <ul {...props(styles.group)}>
            {file.matches.map((match) => {
              const start = match.column - 1;

              return (
                <li key={`${String(match.line)}:${String(match.column)}:${String(match.length)}`}>
                  <Row.Primary
                    title={match.snippet}
                    aria-label={`${file.displayPath}, line ${String(match.line)}, column ${String(match.column)}: ${match.snippet}`}
                    onClick={() =>
                      onOpen({
                        path: file.path,
                        displayPath: file.displayPath,
                        line: match.line,
                        column: match.column,
                        length: match.length,
                      })
                    }
                    xstyle={[text.base, styles.result]}
                  >
                    <code {...props(styles.snippet)}>
                      <span {...props(styles.prefix)}>{match.snippet.slice(0, start)}</span>
                      <mark
                        {...props(styles.match, match.length === 0 && styles.zeroMatch)}
                        aria-label={match.length === 0 ? "Zero-width match" : undefined}
                      >
                        {match.length === 0
                          ? "\u200B"
                          : match.snippet.slice(start, start + match.length)}
                      </mark>
                      <span {...props(styles.suffix)}>
                        {match.snippet.slice(start + match.length)}
                      </span>
                    </code>
                  </Row.Primary>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
