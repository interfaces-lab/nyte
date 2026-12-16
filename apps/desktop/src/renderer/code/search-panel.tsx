import type { Connection } from "@nyte-ai/sdk/connect";
import type { WorkspaceFound, WorkspaceMatch } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { FileTypeIcon } from "@nyte-ai/ui/file-type-icon";
import { Input, InputGroup } from "@nyte-ai/ui/input";
import { Row } from "@nyte-ai/ui/row";
import { intent, surfaceTheme } from "@nyte-ai/ui/surface-theme";
import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { Toggle } from "@nyte-ai/ui/toggle";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { create, props } from "@stylexjs/stylex";
import { useRef, useState } from "react";
import type { ReactElement } from "react";
import { SEARCH_OPTIONS } from "./find-bar.tsx";
import type { MatchOptions } from "./find-bar.tsx";
import { baseName, plural } from "./format.ts";
import { errorMessage } from "../../shared/error-message.ts";

const SEARCH_LIMIT = 400;
const PREVIEW_LEAD = 40;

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

function globs(value: string): string[] {
  return value
    .split(",")
    .map((glob) => glob.trim())
    .filter((glob) => glob.length > 0);
}

async function streamSearch(input: {
  readonly connection: Connection;
  readonly folder: string;
  readonly query: SearchQuery;
  readonly signal: AbortSignal;
  readonly onUpdate: (state: SearchState) => void;
}): Promise<void> {
  const found: WorkspaceFound[] = [];
  let frame = 0;

  const show = (): void => {
    frame = 0;
    if (input.signal.aborted) return;
    input.onUpdate({ running: true, results: [...found], truncated: false, error: null });
  };

  for await (const entry of input.connection.watch(
    "files.search",
    {
      folder: input.folder,
      query: input.query.text.trim(),
      case_sensitive: input.query.caseSensitive,
      whole_word: input.query.wholeWord,
      regex: input.query.regex,
      include: globs(input.query.include),
      exclude: globs(input.query.exclude),
      limit: SEARCH_LIMIT,
    },
    { signal: input.signal },
  )) {
    if (input.signal.aborted) return;
    found.push(entry);
    if (frame === 0) frame = requestAnimationFrame(show);
  }

  cancelAnimationFrame(frame);
  if (input.signal.aborted) return;
  input.onUpdate({
    running: false,
    results: [...found],
    truncated: found.reduce((sum, item) => sum + item.matches.length, 0) >= SEARCH_LIMIT,
    error: null,
  });
}

export function SearchPanel({
  connection,
  folder,
  onOpen,
}: {
  readonly connection: Connection;
  readonly folder: string;
  readonly onOpen: (
    path: string,
    line: number,
    options: { readonly inSplit: boolean; readonly preview: boolean },
  ) => void;
}): ReactElement {
  const [query, setQuery] = useState<SearchQuery>(EMPTY_QUERY);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [state, setState] = useState<SearchState>(IDLE);
  const activeRun = useRef<AbortController | null>(null);
  const debounceTimer = useRef<number | undefined>(undefined);

  useMountEffect(() => () => {
    window.clearTimeout(debounceTimer.current);
    debounceTimer.current = undefined;
    activeRun.current?.abort();
    activeRun.current = null;
  });

  const runSearch = (next: SearchQuery): void => {
    setQuery(next);
    window.clearTimeout(debounceTimer.current);
    debounceTimer.current = undefined;
    activeRun.current?.abort();
    activeRun.current = null;

    if (next.text.trim().length === 0) {
      setState(IDLE);

      return;
    }

    debounceTimer.current = window.setTimeout(() => {
      debounceTimer.current = undefined;
      const controller = new AbortController();
      activeRun.current = controller;

      setState({ running: true, results: [], truncated: false, error: null });

      void streamSearch({
        connection,
        folder,
        query: next,
        signal: controller.signal,
        onUpdate: setState,
      }).catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        setState({
          running: false,
          results: [],
          truncated: false,
          error: errorMessage(cause),
        });
      });
    }, 120);
  };

  const totalMatches = state.results.reduce((sum, file) => sum + file.matches.length, 0);
  const searched = query.text.trim().length > 0;

  return (
    <div {...props(styles.root)}>
      <div {...props(styles.controls)}>
        <InputGroup size="sm">
          <Input
            type="search"
            aria-label="Search files"
            placeholder="Search"
            autoComplete="off"
            spellCheck={false}
            value={query.text}
            onValueChange={(value) => runSearch({ ...query, text: value })}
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
                onPressedChange={(pressed) => runSearch({ ...query, [option]: pressed })}
              >
                {glyph}
              </Toggle>
            ))}
          </div>
        </InputGroup>
        <div {...props(styles.detailsToggle)}>
          <Button
            size="2xs"
            variant="ghost"
            iconOnly
            icon="more-horizontal"
            aria-label="Toggle search details"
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
              autoComplete="off"
              spellCheck={false}
              value={query.include}
              onValueChange={(value) => runSearch({ ...query, include: value })}
            />
            <Input
              size="sm"
              aria-label="Files to exclude"
              placeholder="Files to exclude"
              autoComplete="off"
              spellCheck={false}
              value={query.exclude}
              onValueChange={(value) => runSearch({ ...query, exclude: value })}
            />
          </>
        )}
        {searched && (
          <span aria-live="polite" {...props(styles.summary)}>
            {state.running
              ? "Searching…"
              : `${plural(totalMatches, "result")}${state.truncated ? "+" : ""} in ${plural(state.results.length, "file")}`}
          </span>
        )}
      </div>
      {state.error !== null && (
        <div role="alert" {...props(text.sm, intent.danger, styles.message, styles.error)}>
          {state.error}
        </div>
      )}
      <div {...props(styles.list)}>
        {searched && !state.running && state.results.length === 0 && state.error === null && (
          <p {...props(text.sm, styles.message)}>No results for “{query.text.trim()}”.</p>
        )}
        {state.results.map((file) => (
          <section key={file.path} {...props(styles.group)}>
            <div title={file.path} {...props(styles.fileHeader)}>
              <FileTypeIcon path={file.path} />
              <span {...props(styles.fileName, truncate)}>{baseName(file.path)}</span>
              <span {...props(styles.fileDir, truncate)}>
                {file.path.includes("/") ? file.path.slice(0, file.path.lastIndexOf("/")) : ""}
              </span>
              <span {...props(styles.count)}>{file.matches.length}</span>
            </div>
            {file.matches.map((match, index) => {
              const preview = previewMatch(match);

              return (
                <Row
                  key={`${file.path}:${String(match.line)}:${String(match.column)}:${String(index)}`}
                  interactive
                  xstyle={styles.matchRow}
                >
                  <Row.Primary
                    aria-label={`${file.path} line ${String(match.line)}`}
                    title={`Line ${String(match.line)}`}
                    onClick={(event) =>
                      onOpen(file.path, match.line, {
                        inSplit: event.altKey,
                        preview: !event.altKey,
                      })
                    }
                    onDoubleClick={(event) =>
                      onOpen(file.path, match.line, { inSplit: event.altKey, preview: false })
                    }
                  >
                    <Row.Label xstyle={styles.matchText}>
                      {preview.before}
                      <mark {...props(surfaceTheme.yellow, styles.mark)}>{preview.match}</mark>
                      {preview.after}
                    </Row.Label>
                  </Row.Primary>
                </Row>
              );
            })}
          </section>
        ))}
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
    justifyContent: "flex-end",
  },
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
  fileHeader: {
    display: "flex",
    alignItems: "center",
    gap: space.s1_5,
    paddingBlock: space.s0_5,
    paddingInline: space.s1_5,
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
    color: role.contentSecondary,
    fontSize: type.fontSm,
    lineHeight: type.leadingSm,
    whiteSpace: "pre",
  },
  mark: {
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
