import type { Connection } from "@nyte-ai/sdk/connect";
import type { Result, WorkspaceFound, WorkspaceMatch } from "@nyte-ai/sdk/server";
import { ConfirmDialog } from "@nyte-ai/ui/alert-dialog";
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
import { replacementFor, replacePattern } from "./replace-preview.ts";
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

type Ask = "none" | "confirm" | "pending";

type Answer =
  | { readonly kind: "replaced"; readonly result: Result<"files.replace"> }
  | { readonly kind: "refused"; readonly message: string };

interface Dismissed {
  readonly files: ReadonlySet<string>;
  readonly matches: ReadonlyMap<string, ReadonlySet<string>>;
}

const NOTHING_DISMISSED: Dismissed = { files: new Set(), matches: new Map() };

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

function summary(state: SearchState, results: readonly WorkspaceFound[]): string | undefined {
  if (state.running) return "Searching…";
  if (results.length === 0) return undefined;
  const counted = `${plural(countMatches(results), "result")} in ${plural(results.length, "file")}`;

  return state.truncated
    ? `${counted}. Search limit reached. Narrow your query or filters.`
    : counted;
}

function countMatches(results: readonly WorkspaceFound[]): number {
  return results.reduce((sum, file) => sum + file.matches.length, 0);
}

function spot(match: WorkspaceMatch): string {
  return `${String(match.line)}:${String(match.column)}`;
}

function withoutDismissed(
  results: readonly WorkspaceFound[],
  dismissed: Dismissed,
): readonly WorkspaceFound[] {
  return results.flatMap((file) => {
    const left = dismissed.matches.get(file.path);

    if (dismissed.files.has(file.path)) return [];
    if (left === undefined) return [file];
    const matches = file.matches.filter((match) => !left.has(spot(match)));

    return matches.length === 0 ? [] : [{ path: file.path, matches }];
  });
}

function onNewLine(
  match: WorkspaceMatch,
  gone: readonly WorkspaceMatch[],
  written: (match: WorkspaceMatch) => string | undefined,
): WorkspaceMatch {
  let { text, column } = match;

  for (const other of gone.toReversed()) {
    const now = written(other);

    if (now === undefined) return match;
    text = text.slice(0, other.column - 1) + now + text.slice(other.column - 1 + other.length);
    if (other.column < match.column) column += now.length - other.length;
  }

  return { ...match, text, column };
}

function withoutReplaced(
  results: readonly WorkspaceFound[],
  replaced: ReadonlySet<WorkspaceMatch>,
  written: (match: WorkspaceMatch) => string | undefined,
): readonly WorkspaceFound[] {
  return results.flatMap((file) => {
    const gone = file.matches.filter((match) => replaced.has(match));
    const matches = file.matches
      .filter((match) => !replaced.has(match))
      .map((match) =>
        onNewLine(
          match,
          gone.filter((other) => other.line === match.line),
          written,
        ),
      );

    return matches.length === 0 ? [] : [{ path: file.path, matches }];
  });
}

function confirmText(query: SearchQuery, replacement: string, truncated: boolean): string {
  const what =
    replacement === ""
      ? "Each match is deleted."
      : query.regex
        ? `Each match becomes “${replacement}”, with its groups filled in.`
        : `“${query.text}” becomes “${replacement}”.`;
  const limit = truncated ? " Only the results shown are replaced." : "";

  return `${what}${limit} Files that aren't open are saved, which can't be undone. Open files keep the change unsaved.`;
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
  const [replaceOpen, setReplaceOpen] = useState(false);
  const [replacement, setReplacement] = useState("");
  const [dismissed, setDismissed] = useState(NOTHING_DISMISSED);
  const [ask, setAsk] = useState<Ask>("none");
  const [answer, setAnswer] = useState<Answer>();
  const queryNow = useRef(query);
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
    queryNow.current = next;
    setQuery(next);
    setFolded(new Set());
    setCurrent(undefined);
    setDismissed(NOTHING_DISMISSED);
    setAnswer(undefined);
    search(next, TYPING_MS, false);
  };

  const replace = (files: readonly WorkspaceFound[]): void => {
    const asked = query;
    const written = replacement;

    void connection
      .call("files.replace", {
        folder,
        query: asked.text,
        regex: asked.regex,
        case_sensitive: asked.caseSensitive,
        replacement: written,
        files: [...files],
      })
      .then(
        (result): Answer => ({ kind: "replaced", result }),
        (cause: unknown): Answer => ({ kind: "refused", message: errorMessage(cause) }),
      )
      .then((next) => {
        setAsk("none");
        if (asked !== queryNow.current) return;
        setAnswer(next);
        if (next.kind === "refused") return;
        const skipped = new Set(next.result.skipped?.map((skip) => skip.path));
        const replaced = new Set(
          files.filter((file) => !skipped.has(file.path)).flatMap((file) => file.matches),
        );

        const pattern = replacePattern(asked);

        setState((before) => ({
          ...before,
          results: withoutReplaced(before.results, replaced, (match) =>
            pattern === undefined ? undefined : replacementFor(match, pattern, asked, written),
          ),
        }));
      });
  };

  const dismissFile = (path: string): void =>
    setDismissed((before) => ({ ...before, files: new Set(before.files).add(path) }));

  const dismissMatch = (path: string, match: WorkspaceMatch): void =>
    setDismissed((before) => ({
      ...before,
      matches: new Map(before.matches).set(
        path,
        new Set(before.matches.get(path)).add(spot(match)),
      ),
    }));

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

  const replaces = connection.supports("files.replace");
  const pattern = replaces && replaceOpen ? replacePattern(query) : undefined;
  const results = replaces ? withoutDismissed(state.results, dismissed) : state.results;
  const count = countMatches(results);
  const canReplaceAll = count > 0 && !state.running;
  const searched = query.text.trim() !== "";
  const counted = searched && state.error === null ? summary(state, results) : undefined;
  const filter = filterText(query);
  const rowKeys = results.flatMap((file) => [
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
      <div {...props(styles.controls, replaces && styles.controlsWithReplace)}>
        {replaces && (
          <Button
            size="sm"
            variant="ghost"
            iconOnly
            icon={replaceOpen ? "chevron-down" : "chevron-right"}
            aria-label="Toggle Replace"
            aria-expanded={replaceOpen}
            onClick={() => setReplaceOpen((open) => !open)}
          />
        )}
        <div {...props(styles.fields)}>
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
          {replaces && replaceOpen && (
            <InputGroup size="sm">
              <Input
                aria-label="Replace"
                placeholder="Replace"
                autoComplete="off"
                spellCheck={false}
                value={replacement}
                onValueChange={(value) => {
                  setReplacement(value);
                  setAnswer(undefined);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && event.metaKey && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    if (canReplaceAll) setAsk("confirm");
                  }
                }}
              />
              <Button
                size="2xs"
                variant="ghost"
                aria-keyshortcuts="Meta+Enter"
                disabled={!canReplaceAll}
                onClick={() => setAsk("confirm")}
              >
                Replace All
              </Button>
            </InputGroup>
          )}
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
      </div>
      {state.error !== null && (
        <div role="alert" {...props(text.sm, intent.danger, styles.message, styles.error)}>
          {state.error}
        </div>
      )}
      {answer?.kind === "refused" && (
        <div role="alert" {...props(text.sm, intent.danger, styles.message, styles.error)}>
          {answer.message}
        </div>
      )}
      {answer?.kind === "replaced" && <ReplaceOutcome result={answer.result} />}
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
        {results.map((file) => {
          const open = !folded.has(file.path);
          const headingKey = fileKey(file.path);
          const name = baseName(file.path);
          const directory = file.path.slice(0, Math.max(0, file.path.lastIndexOf("/")));
          const newTexts = file.matches.map((match) =>
            pattern === undefined ? undefined : replacementFor(match, pattern, query, replacement),
          );

          return (
            <section key={file.path} {...props(styles.group)}>
              <Row interactive revealActions={replaces} xstyle={styles.fileRow}>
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
                  <span {...props(styles.fileName, truncate)}>{name}</span>
                  <span {...props(styles.fileDir, truncate)}>{directory}</span>
                  <span {...props(styles.count)}>{file.matches.length}</span>
                </Row.Primary>
                {replaces && (
                  <ReplaceActions
                    replaceLabel={
                      newTexts.some((newText) => newText !== undefined)
                        ? `Replace in ${name}`
                        : undefined
                    }
                    dismissLabel={`Dismiss ${name}`}
                    onReplace={() => replace([file])}
                    onDismiss={() => dismissFile(file.path)}
                  />
                )}
              </Row>
              {open &&
                file.matches.map((match, index) => {
                  const key = matchKey(file.path, match, index);
                  const lineText = `line ${String(match.line)}`;
                  const at = `${lineText}, column ${String(match.column)}`;
                  const preview = previewMatch(match);
                  const newText = newTexts[index];

                  return (
                    <Row key={key} interactive revealActions={replaces} xstyle={styles.matchRow}>
                      <Row.Primary
                        data-search-row="match"
                        data-search-file={file.path}
                        data-search-key={key}
                        tabIndex={tabStop === key ? 0 : -1}
                        aria-label={
                          newText === undefined
                            ? `${file.path}, ${lineText}: ${match.text.trim()}`
                            : `${file.path}, ${lineText}: ${preview.match} becomes ${newText === "" ? "nothing" : newText}`
                        }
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
                        <MatchText preview={preview} becomes={newText} />
                      </Row.Primary>
                      {replaces && (
                        <ReplaceActions
                          replaceLabel={newText === undefined ? undefined : `Replace ${at}`}
                          dismissLabel={`Dismiss ${at}`}
                          onReplace={() => replace([{ path: file.path, matches: [match] }])}
                          onDismiss={() => dismissMatch(file.path, match)}
                        />
                      )}
                    </Row>
                  );
                })}
            </section>
          );
        })}
      </div>
      {replaces && (
        <ConfirmDialog
          open={ask !== "none"}
          pending={ask === "pending"}
          onClose={() => setAsk("none")}
          title={`Replace ${plural(count, "result")} in ${plural(results.length, "file")}?`}
          description={confirmText(query, replacement, state.truncated)}
          confirmLabel="Replace All"
          onConfirm={() => {
            setAsk("pending");
            replace(results);
          }}
        />
      )}
    </div>
  );
}

function MatchText({
  preview,
  becomes,
}: {
  readonly preview: MatchPreview;
  readonly becomes: string | undefined;
}): ReactElement {
  return (
    <span {...props(styles.matchText)}>
      <span {...props(styles.before, becomes !== undefined && styles.beforeReplaced)}>
        <span>{preview.before}</span>
      </span>
      {becomes === undefined ? (
        <mark {...props(surfaceTheme.yellow, styles.mark)}>{preview.match}</mark>
      ) : (
        <>
          <del {...props(surfaceTheme.red, styles.mark, styles.removed)}>{preview.match}</del>
          {becomes !== "" && (
            <ins {...props(surfaceTheme.green, styles.mark, styles.added)}>{becomes}</ins>
          )}
        </>
      )}
      <span {...props(styles.after)}>{preview.after}</span>
    </span>
  );
}

function ReplaceActions({
  replaceLabel,
  dismissLabel,
  onReplace,
  onDismiss,
}: {
  readonly replaceLabel: string | undefined;
  readonly dismissLabel: string;
  readonly onReplace: () => void;
  readonly onDismiss: () => void;
}): ReactElement {
  return (
    <Row.Actions>
      {replaceLabel !== undefined && (
        <Button
          size="2xs"
          variant="ghost"
          iconOnly
          icon="checkmark"
          aria-label={replaceLabel}
          title={replaceLabel}
          onClick={onReplace}
        />
      )}
      <Button
        size="2xs"
        variant="ghost"
        iconOnly
        icon="x"
        aria-label={dismissLabel}
        title={dismissLabel}
        onClick={onDismiss}
      />
    </Row.Actions>
  );
}

function ReplaceOutcome({ result }: { readonly result: Result<"files.replace"> }): ReactElement {
  return (
    <div role="status" {...props(text.sm, styles.message, styles.outcome)}>
      <p {...props(styles.paragraph)}>
        {result.replaced === 0
          ? "Nothing was replaced."
          : `Replaced ${plural(result.replaced, "result")} in ${plural(result.files, "file")}.`}
      </p>
      {result.skipped?.map((skip) => (
        <p key={skip.path} {...props(styles.paragraph, styles.skipped)}>
          <span {...props(intent.warning, styles.skippedIcon)}>
            <Icon name="triangle-alert" size="xs" />
          </span>
          <span>{`${baseName(skip.path)} was left as it was: ${skip.message}.`}</span>
        </p>
      ))}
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
    alignItems: "flex-start",
    gap: space.s0_5,
    paddingInline: space.s2,
    flexShrink: 0,
  },
  controlsWithReplace: { paddingInlineStart: space.s1 },
  fields: {
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minWidth: 0,
    gap: space.s1,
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
  beforeReplaced: { maxWidth: "40%" },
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
  removed: { flexShrink: 1, maxWidth: "35%", textDecorationLine: "line-through" },
  added: { flexShrink: 1, maxWidth: "50%", textDecorationLine: "none" },
  message: {
    margin: 0,
    paddingBlock: space.s2,
    paddingInline: space.s2,
    color: role.contentTertiary,
    textWrap: "pretty",
  },
  error: { color: role.contentSecondary },
  outcome: {
    display: "flex",
    flexDirection: "column",
    gap: space.s1,
    marginInline: space.s2,
    paddingInline: space.s2,
    borderRadius: radius.control,
    backgroundColor: role.fillTertiary,
    color: role.contentSecondary,
  },
  paragraph: { margin: 0 },
  skipped: { display: "flex", gap: space.s1_5 },
  skippedIcon: {
    display: "flex",
    flexShrink: 0,
    paddingBlockStart: space.px,
    color: role.contentAccent,
  },
});
