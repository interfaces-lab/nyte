import type { Connection } from "@nyte-ai/sdk/connect";
import type { WorkspaceFound, WorkspaceMatch } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { FileTypeIcon } from "@nyte-ai/ui/file-type-icon";
import { Icon } from "@nyte-ai/ui/icon";
import { Input, InputGroup } from "@nyte-ai/ui/input";
import { Row } from "@nyte-ai/ui/row";
import { intent, surfaceTheme } from "@nyte-ai/ui/surface-theme";
import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { Toggle } from "@nyte-ai/ui/toggle";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { create, props } from "@stylexjs/stylex";
import { useEffect, useEffectEvent, useImperativeHandle, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, ReactElement, Ref } from "react";
import { filePatterns } from "../lib/file-patterns.ts";
import { documentSaves } from "./document-saves.ts";
import { SEARCH_OPTIONS } from "./find-bar.tsx";
import type { MatchOptions } from "./find-bar.tsx";
import { baseName, plural } from "./format.ts";
import type { WorkspaceFeed } from "./workspace-feed.ts";
import { errorMessage } from "../../shared/error-message.ts";

const SEARCH_LIMIT = 400;
const PREVIEW_LEAD = 40;
const TYPING_MS = 120;
const CHANGED_MS = 500;

interface SearchQuery extends MatchOptions {
  readonly text: string;
  readonly include: string;
  readonly exclude: string;
}

interface SearchState {
  readonly running: boolean;
  readonly results: readonly WorkspaceFound[];
  readonly truncated: boolean;
  readonly error: string | null;
}

const IDLE: SearchState = { running: false, results: [], truncated: false, error: null };

const EMPTY_QUERY: SearchQuery = {
  text: "",
  caseSensitive: false,
  wholeWord: false,
  regex: false,
  include: "",
  exclude: "",
};

interface MatchPreview {
  readonly before: string;
  readonly match: string;
  readonly after: string;
}

export function previewMatch(match: WorkspaceMatch): MatchPreview {
  const start = match.column - 1;
  const end = start + match.length;
  const lead = match.text.slice(0, start).trimStart();
  const tail = lead.slice(-PREVIEW_LEAD);
  const wordStart = tail.indexOf(" ") + 1;

  return {
    before: lead.length > PREVIEW_LEAD ? `…${tail.slice(wordStart)}` : lead,
    match: match.text.slice(start, end),
    after: match.text.slice(end).trimEnd(),
  };
}

async function streamSearch(input: {
  readonly connection: Connection;
  readonly folder: string;
  readonly query: SearchQuery;
  readonly signal: AbortSignal;
  readonly onFound: (results: readonly WorkspaceFound[]) => void;
}): Promise<SearchState> {
  const found: WorkspaceFound[] = [];
  let frame = 0;

  const show = (): void => {
    frame = 0;
    if (!input.signal.aborted) input.onFound([...found]);
  };

  const events = input.connection
    .watch(
      "files.search",
      {
        folder: input.folder,
        query: input.query.text,
        case_sensitive: input.query.caseSensitive,
        whole_word: input.query.wholeWord,
        regex: input.query.regex,
        include: filePatterns(input.query.include),
        exclude: filePatterns(input.query.exclude),
        limit: SEARCH_LIMIT,
      },
      { signal: input.signal },
    )
    [Symbol.asyncIterator]();

  try {
    let next = await events.next();

    while (next.done !== true) {
      found.push(next.value);
      if (frame === 0) frame = requestAnimationFrame(show);
      next = await events.next();
    }

    return {
      running: false,
      results: found,
      truncated: next.value?.truncated === true,
      error: null,
    };
  } finally {
    cancelAnimationFrame(frame);
  }
}

function summary(state: SearchState): string | undefined {
  if (state.running) return "Searching…";
  if (state.results.length === 0) return undefined;
  const matches = state.results.reduce((sum, file) => sum + file.matches.length, 0);
  const counted = `${plural(matches, "result")} in ${plural(state.results.length, "file")}`;

  return state.truncated
    ? `${counted}. Search limit reached. Narrow your query or filters.`
    : counted;
}

function filterText(query: SearchQuery): string | undefined {
  const include = query.include.trim();
  const exclude = query.exclude.trim();

  if (include === "") return exclude === "" ? undefined : `Not in ${exclude}`;

  return exclude === "" ? `Only in ${include}` : `Only in ${include}, not in ${exclude}`;
}

function fileKey(path: string): string {
  return `file:${path}`;
}

function matchKey(path: string, match: WorkspaceMatch, index: number): string {
  return `${path}:${String(match.line)}:${String(match.column)}:${String(index)}`;
}

function listStep(event: ReactKeyboardEvent<HTMLElement>): HTMLElement | undefined {
  const rows = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-search-row]")];
  const at =
    document.activeElement instanceof HTMLElement ? rows.indexOf(document.activeElement) : -1;

  switch (event.key) {
    case "ArrowDown":
      return rows[Math.min(at + 1, rows.length - 1)];
    case "ArrowUp":
      return rows[at - 1];
    case "Home":
      return rows[0];
    case "End":
      return rows.at(-1);
    default:
      return undefined;
  }
}

export interface SearchHandle {
  /** Takes the keyboard, and looks for the text when there is some. */
  readonly find: (text: string) => void;
}

export function SearchPanel({
  connection,
  folder,
  feed,
  shown = true,
  ref,
  onOpen,
}: {
  readonly connection: Connection;
  readonly folder: string;
  readonly feed?: Pick<WorkspaceFeed, "subscribe" | "get">;
  /** False while another view of the sidebar covers the panel, which keeps its search. */
  readonly shown?: boolean;
  readonly ref?: Ref<SearchHandle>;
  readonly onOpen: (
    path: string,
    match: WorkspaceMatch,
    options: { readonly inSplit: boolean; readonly preview: boolean },
  ) => void;
}): ReactElement {
  const [query, setQuery] = useState<SearchQuery>(EMPTY_QUERY);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [state, setState] = useState<SearchState>(IDLE);
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const [current, setCurrent] = useState<string>();
  const activeRun = useRef<AbortController | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const stale = useRef(false);
  const list = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);

  const stop = (): void => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    activeRun.current?.abort();
    activeRun.current = null;
  };

  useMountEffect(() => stop);

  const search = (next: SearchQuery, delay: number, again: boolean): void => {
    stop();
    stale.current = false;

    if (next.text.trim() === "") {
      setState(IDLE);

      return;
    }

    if (!again) setState((before) => ({ ...before, running: true, error: null }));
    timer.current = window.setTimeout(() => {
      const controller = new AbortController();

      timer.current = undefined;
      activeRun.current = controller;
      void streamSearch({
        connection,
        folder,
        query: next,
        signal: controller.signal,
        onFound: (results) => {
          if (!again) setState({ running: true, results, truncated: false, error: null });
        },
      })
        .catch((cause: unknown) => ({ ...IDLE, error: errorMessage(cause) }))
        .then((done) => {
          if (!controller.signal.aborted) setState(done);
        });
    }, delay);
  };

  const change = (next: SearchQuery): void => {
    setQuery(next);
    setFolded(new Set());
    setCurrent(undefined);
    search(next, TYPING_MS, false);
  };

  useImperativeHandle(ref, () => ({
    find: (text) => {
      if (text !== "" && text !== query.text) change({ ...query, text });
      field.current?.focus();
      field.current?.select();
    },
  }));

  const outdated = useEffectEvent((): void => {
    if (query.text.trim() === "" || state.running) return;
    if (shown) search(query, CHANGED_MS, true);
    else stale.current = true;
  });

  useMountEffect(() => {
    let seen = feed?.get();
    const stopSaves = documentSaves.subscribe(() => outdated());
    const stopFeed = feed?.subscribe(() => {
      const next = feed.get();
      const same = seen?.files === next.files && seen.changes === next.changes;
      const first = seen?.loading === true;

      seen = next;
      if (!same && !first) outdated();
    });

    return () => {
      stopSaves();
      stopFeed?.();
    };
  });

  const showAgain = useEffectEvent((): void => {
    if (shown && stale.current) search(query, 0, true);
  });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- brings results that went stale behind another view up to date as the panel shows
  useEffect(() => showAgain(), [shown]);

  const searched = query.text.trim() !== "";
  const counted = searched && state.error === null ? summary(state) : undefined;
  const filter = filterText(query);
  const rowKeys = state.results.flatMap((file) => [
    fileKey(file.path),
    ...(folded.has(file.path)
      ? []
      : file.matches.map((match, index) => matchKey(file.path, match, index))),
  ]);
  const tabStop = current !== undefined && rowKeys.includes(current) ? current : rowKeys[0];

  const fold = (path: string, open: boolean): void => {
    setFolded((before) => {
      const next = new Set(before);

      if (open) next.delete(path);
      else next.add(path);

      return next;
    });
  };

  const handleListKeyDown = (event: ReactKeyboardEvent<HTMLElement>): void => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const row = document.activeElement;

    if (!(row instanceof HTMLElement) || row.dataset["searchRow"] === undefined) return;
    const path = row.dataset["searchFile"] ?? "";
    const isHeading = row.dataset["searchRow"] === "file";

    if (event.key === "ArrowUp" && row === event.currentTarget.querySelector("[data-search-row]")) {
      event.preventDefault();
      event.currentTarget.parentElement?.querySelector("input")?.focus();
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      if (isHeading) fold(path, false);
      else {
        [...event.currentTarget.querySelectorAll<HTMLElement>('[data-search-row="file"]')]
          .find((heading) => heading.dataset["searchFile"] === path)
          ?.focus();
      }
    } else if (event.key === "ArrowRight" && isHeading) {
      event.preventDefault();
      fold(path, true);
    } else {
      const next = listStep(event);

      if (next === undefined) return;
      event.preventDefault();
      next.focus();
      next.scrollIntoView({ block: "nearest" });
    }
  };

  return (
    <div {...props(styles.root)}>
      <div {...props(styles.controls)}>
        <InputGroup size="sm">
          <Input
            ref={field}
            type="search"
            aria-label="Search files"
            placeholder="Search"
            autoComplete="off"
            spellCheck={false}
            value={query.text}
            onValueChange={(value) => change({ ...query, text: value })}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Enter") {
                event.preventDefault();
                search(query, 0, false);
              } else if (event.key === "ArrowDown") {
                event.preventDefault();
                list.current
                  ?.querySelector<HTMLElement>('[data-search-row][tabindex="0"]')
                  ?.focus();
              }
            }}
          />
          <div role="group" aria-label="Search options" {...props(styles.options)}>
            {SEARCH_OPTIONS.map(([option, label, glyph]) => (
              <Toggle
                key={option}
                iconOnly
                size="xs"
                aria-label={label}
                title={label}
                pressed={query[option]}
                onPressedChange={(pressed) => change({ ...query, [option]: pressed })}
              >
                {glyph}
              </Toggle>
            ))}
          </div>
        </InputGroup>
        <div {...props(styles.detailsToggle)}>
          {!detailsOpen && filter !== undefined && (
            <span title={filter} {...props(styles.summary, styles.filter, truncate)}>
              {filter}
            </span>
          )}
          <Button
            size="2xs"
            variant="ghost"
            iconOnly
            icon="more-horizontal"
            aria-label="Search Details"
            aria-expanded={detailsOpen}
            onClick={() => setDetailsOpen((open) => !open)}
          />
        </div>
        {detailsOpen && (
          <>
            <Input
              size="sm"
              aria-label="Files to include"
              placeholder="Files to include"
              title="Folders or glob patterns separated by commas, for example src, *.ts"
              autoComplete="off"
              spellCheck={false}
              value={query.include}
              onValueChange={(value) => change({ ...query, include: value })}
            />
            <Input
              size="sm"
              aria-label="Files to exclude"
              placeholder="Files to exclude"
              title="Folders or glob patterns separated by commas, for example dist, *.test.*"
              autoComplete="off"
              spellCheck={false}
              value={query.exclude}
              onValueChange={(value) => change({ ...query, exclude: value })}
            />
          </>
        )}
        <span aria-live="polite" {...props(styles.summary)}>
          {counted}
        </span>
      </div>
      {state.error !== null && (
        <div role="alert" {...props(text.sm, intent.danger, styles.message, styles.error)}>
          {state.error}
        </div>
      )}
      <div
        ref={list}
        role="group"
        aria-label="Search results"
        onKeyDown={handleListKeyDown}
        onFocus={(event) => setCurrent(event.target.dataset["searchKey"])}
        {...props(styles.list)}
      >
        {searched && !state.running && state.results.length === 0 && state.error === null && (
          <p role="status" {...props(text.sm, styles.message)}>
            No results for “{query.text}”.
          </p>
        )}
        {state.results.map((file) => {
          const open = !folded.has(file.path);
          const headingKey = fileKey(file.path);
          const directory = file.path.slice(0, Math.max(0, file.path.lastIndexOf("/")));

          return (
            <section key={file.path} {...props(styles.group)}>
              <Row interactive xstyle={styles.fileRow}>
                <Row.Primary
                  data-search-row="file"
                  data-search-file={file.path}
                  data-search-key={headingKey}
                  tabIndex={tabStop === headingKey ? 0 : -1}
                  title={file.path}
                  aria-label={`${file.path}, ${plural(file.matches.length, "result")}`}
                  aria-expanded={open}
                  onClick={() => fold(file.path, !open)}
                  xstyle={styles.fileHeader}
                >
                  <Icon name={open ? "chevron-down" : "chevron-right"} size="2xs" />
                  <FileTypeIcon path={file.path} />
                  <span {...props(styles.fileName, truncate)}>{baseName(file.path)}</span>
                  <span {...props(styles.fileDir, truncate)}>{directory}</span>
                  <span {...props(styles.count)}>{file.matches.length}</span>
                </Row.Primary>
              </Row>
              {open &&
                file.matches.map((match, index) => {
                  const preview = previewMatch(match);
                  const key = matchKey(file.path, match, index);

                  return (
                    <Row key={key} interactive xstyle={styles.matchRow}>
                      <Row.Primary
                        data-search-row="match"
                        data-search-file={file.path}
                        data-search-key={key}
                        tabIndex={tabStop === key ? 0 : -1}
                        aria-label={`${file.path}, line ${String(match.line)}: ${match.text.trim()}`}
                        title={`Line ${String(match.line)}`}
                        onClick={(event) => {
                          if (event.altKey && event.detail > 1) return;
                          onOpen(file.path, match, {
                            inSplit: event.altKey,
                            preview: !event.altKey,
                          });
                        }}
                        onDoubleClick={(event) => {
                          if (event.altKey) return;
                          onOpen(file.path, match, { inSplit: false, preview: false });
                        }}
                      >
                        <span {...props(styles.matchText)}>
                          <span {...props(styles.before)}>
                            <span>{preview.before}</span>
                          </span>
                          <mark {...props(surfaceTheme.yellow, styles.mark)}>{preview.match}</mark>
                          <span {...props(styles.after)}>{preview.after}</span>
                        </span>
                      </Row.Primary>
                    </Row>
                  );
                })}
            </section>
          );
        })}
      </div>
    </div>
  );
}

const styles = create({
  root: {
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minHeight: 0,
    gap: space.s1_5,
    paddingBlockStart: space.s1,
  },
  controls: {
    display: "flex",
    flexDirection: "column",
    gap: space.s1,
    paddingInline: space.s2,
    flexShrink: 0,
  },
  options: {
    display: "flex",
    alignItems: "center",
    gap: space.px,
  },
  detailsToggle: {
    display: "flex",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: space.s1,
  },
  filter: { flex: 1, minWidth: 0 },
  summary: {
    color: role.contentTertiary,
    fontSize: type.fontSm,
    lineHeight: type.leadingSm,
    fontVariantNumeric: "tabular-nums",
  },
  list: {
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minHeight: 0,
    overflowY: "auto",
    paddingInline: space.s1_5,
    paddingBlockEnd: space.s2,
    gap: space.s1_5,
  },
  group: {
    display: "flex",
    flexDirection: "column",
    gap: space.px,
  },
  fileRow: { paddingInline: space.s1_5 },
  fileHeader: {
    gap: space.s1_5,
    color: role.contentPrimary,
    fontSize: type.fontSm,
    lineHeight: type.leadingSm,
    fontWeight: type.weightMedium,
  },
  fileName: { flexShrink: 0, maxWidth: "60%" },
  fileDir: {
    flex: 1,
    minWidth: 0,
    color: role.contentTertiary,
    fontSize: type.fontSm,
    lineHeight: type.leadingSm,
  },
  count: {
    flexShrink: 0,
    color: role.contentTertiary,
    fontSize: type.fontSm,
    lineHeight: type.leadingSm,
    fontVariantNumeric: "tabular-nums",
  },
  matchRow: {
    paddingInlineStart: space.s6,
  },
  matchText: {
    display: "flex",
    flex: 1,
    minWidth: 0,
    color: role.contentSecondary,
    fontSize: type.fontSm,
    lineHeight: type.leadingSm,
    whiteSpace: "pre",
  },
  before: {
    display: "flex",
    justifyContent: "flex-end",
    minWidth: 0,
    maxWidth: "50%",
    overflow: "hidden",
  },
  after: { flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" },
  mark: {
    flexShrink: 0,
    maxWidth: "65%",
    overflow: "hidden",
    textOverflow: "ellipsis",
    borderRadius: radius.indicator,
    backgroundColor: role.fillPrimary,
    color: role.contentPrimary,
  },
  message: {
    margin: 0,
    paddingBlock: space.s2,
    paddingInline: space.s2,
    color: role.contentTertiary,
    textWrap: "pretty",
  },
  error: { color: role.contentSecondary },
});
