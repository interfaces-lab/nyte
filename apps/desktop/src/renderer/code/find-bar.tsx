import { Button } from "@nyte-ai/ui/button";
import type { SearchParams } from "@nyte-ai/ui/diffs";
import type { Editor } from "@nyte-ai/ui/diffs/edit";
import { Input, InputGroup } from "@nyte-ai/ui/input";
import { floatingSurfaceStyles } from "@nyte-ai/ui/styles/floating-surface.stylex";
import { layer, space, target as targetSize } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { Toggle } from "@nyte-ai/ui/toggle";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { create, props } from "@stylexjs/stylex";
import { useRef, useState } from "react";
import type { ReactElement } from "react";
import { primaryModifier } from "../lib/window-keys.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";

interface FindBarProps {
  readonly editor: () => Editor<"file"> | undefined;
  readonly open: boolean;
  readonly showReplace: boolean;
  readonly onClose: () => void;
  readonly onToggleReplace: () => void;
  /** What the bar looks for as it changes, and undefined once it closes. */
  readonly onSearch: (search: SearchParams | undefined) => void;
}

export interface MatchOptions {
  readonly caseSensitive: boolean;
  readonly wholeWord: boolean;
  readonly regex: boolean;
}

interface FindQuery extends MatchOptions {
  readonly text: string;
}

type MatchSpan = readonly [start: number, end: number];

interface FindMatches {
  readonly all: readonly MatchSpan[];
  readonly currentIndex: number | undefined;
  readonly invalid: boolean;
}

const EMPTY_MATCHES: FindMatches = {
  all: [],
  currentIndex: undefined,
  invalid: false,
};

export const SEARCH_OPTIONS = [
  ["caseSensitive", "Match case", "Aa"],
  ["wholeWord", "Match whole word", "ab"],
  ["regex", "Use regular expression", ".*"],
] as const;

function invalidRegex(pattern: string, regex: boolean): boolean {
  if (!regex || pattern === "") return false;

  try {
    return !(new RegExp(pattern) instanceof RegExp);
  } catch {
    return true;
  }
}

export function selectedQueryText(current: Editor<"file"> | undefined): string {
  const editState = current?.getEditState();
  const selection = current?.getViewState().selections?.at(-1);

  if (editState === undefined || selection === undefined) return "";
  if (selection.start.line !== selection.end.line) return "";
  if (selection.start.character === selection.end.character) return "";

  return editState.document.getText(selection);
}

function selectMatchSpan(current: Editor<"file">, span: MatchSpan): void {
  const doc = current.getEditState()?.document;

  if (doc === undefined) return;

  current.setSelections(
    [
      {
        start: doc.positionAt(span[0]),
        end: doc.positionAt(span[1]),
        direction: "forward",
      },
    ],
    { preserveFocus: true },
  );
}

function searchEditor(
  current: Editor<"file"> | undefined,
  query: FindQuery,
  replaceText: string,
): { readonly matches: readonly MatchSpan[]; readonly invalid: boolean } {
  if (query.text === "") return { matches: [], invalid: false };
  if (invalidRegex(query.text, query.regex)) return { matches: [], invalid: true };

  const doc = current?.getEditState()?.document;

  if (doc === undefined) return { matches: [], invalid: false };

  return {
    matches: doc.search({
      text: query.text,
      replaceText,
      caseSensitive: query.caseSensitive,
      wholeWord: query.wholeWord,
      regex: query.regex,
    }),
    invalid: false,
  };
}

function nearestMatchIndex(matches: readonly MatchSpan[], offset: number): number {
  const index = matches.findIndex(([start]) => start >= offset);

  return index === -1 ? 0 : index;
}

function countLabel(queryText: string, state: FindMatches): string {
  if (queryText === "") return "";
  if (state.invalid) return "Invalid pattern";
  if (state.all.length === 0) return "No results";

  const current = state.currentIndex === undefined ? "?" : String(state.currentIndex + 1);

  return `${current} of ${String(state.all.length)}`;
}

export function FindBar({
  editor,
  open,
  showReplace,
  onClose,
  onToggleReplace,
  onSearch,
}: FindBarProps): ReactElement | null {
  if (!open) return null;

  return (
    <OpenFindBar
      editor={editor}
      showReplace={showReplace}
      onClose={onClose}
      onToggleReplace={onToggleReplace}
      onSearch={onSearch}
    />
  );
}

function OpenFindBar({
  editor,
  showReplace,
  onClose,
  onToggleReplace,
  onSearch,
}: Omit<FindBarProps, "open">): ReactElement {
  const findInput = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState<FindQuery>(() => ({
    text: selectedQueryText(editor()),
    caseSensitive: false,
    wholeWord: false,
    regex: false,
  }));
  const [replaceText, setReplaceText] = useState("");
  const [matches, setMatches] = useState<FindMatches>(EMPTY_MATCHES);

  const searchOrClear = (
    nextQuery: FindQuery,
    nextReplace: string,
  ): { readonly current: Editor<"file">; readonly matches: readonly MatchSpan[] } | undefined => {
    const current = editor();
    const result = searchEditor(current, nextQuery, nextReplace);

    if (result.invalid || result.matches.length === 0 || current === undefined) {
      setMatches({
        all: result.matches,
        currentIndex: undefined,
        invalid: result.invalid,
      });

      return undefined;
    }

    return { current, matches: result.matches };
  };

  const runSearch = (nextQuery: FindQuery, nextReplace: string, preferredOffset?: number): void => {
    onSearch({ ...nextQuery, replaceText: nextReplace });
    const found = searchOrClear(nextQuery, nextReplace);

    if (found === undefined) return;
    const { current, matches: nextMatches } = found;
    const doc = current.getEditState()?.document;
    const caret = current.getViewState().selections?.at(-1)?.start;
    const anchorOffset =
      preferredOffset ?? (doc !== undefined && caret !== undefined ? doc.offsetAt(caret) : 0);
    const nextIndex = nearestMatchIndex(nextMatches, anchorOffset);
    const span = nextMatches[nextIndex];

    if (span !== undefined) selectMatchSpan(current, span);
    setMatches({
      all: nextMatches,
      currentIndex: nextIndex,
      invalid: false,
    });
  };

  useMountEffect(() => {
    findInput.current?.focus();
    findInput.current?.select();

    if (query.text !== "") {
      runSearch(query, replaceText);
    }

    return () => onSearch(undefined);
  });

  const updateQuery = (next: FindQuery): void => {
    setQuery(next);
    runSearch(next, replaceText);
  };

  const navigate = (direction: "next" | "previous"): void => {
    const found = searchOrClear(query, replaceText);

    if (found === undefined) return;
    const { current, matches: nextMatches } = found;
    const total = nextMatches.length;
    const step = direction === "next" ? 1 : -1;
    const nextIndex =
      matches.currentIndex === undefined
        ? direction === "next"
          ? 0
          : total - 1
        : (matches.currentIndex + step + total) % total;
    const span = nextMatches[nextIndex];

    if (span !== undefined) selectMatchSpan(current, span);
    setMatches({
      all: nextMatches,
      currentIndex: nextIndex,
      invalid: false,
    });
  };

  const replaceCurrent = (): void => {
    const found = searchOrClear(query, replaceText);

    if (found === undefined) return;
    const { current, matches: nextMatches } = found;
    const activeIndex =
      matches.currentIndex !== undefined && matches.currentIndex < nextMatches.length
        ? matches.currentIndex
        : 0;
    const activeMatch = nextMatches[activeIndex];

    if (activeMatch === undefined) return;

    const after = current.replaceSearchMatches([[activeMatch[0], activeMatch[1]]], {
      text: query.text,
      replaceText,
      caseSensitive: query.caseSensitive,
      wholeWord: query.wholeWord,
      regex: query.regex,
    });

    runSearch(query, replaceText, after?.[1] ?? activeMatch[0]);
  };

  const replaceAll = (): void => {
    const found = searchOrClear(query, replaceText);

    if (found === undefined) return;
    const { current, matches: nextMatches } = found;

    current.replaceSearchMatches(
      nextMatches.map(([start, end]) => [start, end]),
      {
        text: query.text,
        replaceText,
        caseSensitive: query.caseSensitive,
        wholeWord: query.wholeWord,
        regex: query.regex,
      },
    );

    runSearch(query, replaceText, 0);
  };

  const close = (): void => {
    onClose();
    editor()?.focus();
  };

  const count = countLabel(query.text, matches);
  const found = matches.all.length > 0;

  return (
    <div
      role="search"
      aria-label="Find in file"
      {...props(text.sm, floatingSurfaceStyles.popup, styles.widget)}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;

        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          close();

          return;
        }

        if (
          primaryModifier(event, getShellBridge().platform === "darwin") &&
          event.key.toLowerCase() === "f"
        ) {
          event.preventDefault();
          event.stopPropagation();

          if (event.altKey) {
            onToggleReplace();
          } else {
            findInput.current?.focus();
            findInput.current?.select();
          }
        }
      }}
    >
      <Button
        iconOnly
        size="sm"
        icon={showReplace ? "chevron-down" : "chevron-right"}
        aria-label="Toggle replace"
        aria-expanded={showReplace}
        onClick={onToggleReplace}
      />
      <InputGroup>
        <Input
          ref={findInput}
          type="text"
          autoComplete="off"
          spellCheck={false}
          aria-label="Find in file"
          aria-invalid={matches.invalid}
          placeholder="Find"
          value={query.text}
          onValueChange={(value, details) => {
            if (details.event instanceof InputEvent && details.event.isComposing) {
              setQuery({ ...query, text: value });

              return;
            }

            updateQuery({ ...query, text: value });
          }}
          onCompositionEnd={(event) => updateQuery({ ...query, text: event.currentTarget.value })}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            navigate(event.shiftKey ? "previous" : "next");
          }}
        />
        <div role="group" aria-label="Search options" {...props(styles.options)}>
          {SEARCH_OPTIONS.map(([option, label, glyph]) => (
            <Toggle
              key={option}
              iconOnly
              size="sm"
              aria-label={label}
              title={label}
              pressed={query[option]}
              onPressedChange={(pressed) => updateQuery({ ...query, [option]: pressed })}
            >
              {glyph}
            </Toggle>
          ))}
        </div>
      </InputGroup>
      <div {...props(styles.actions)}>
        <span aria-live="polite" {...props(styles.count, !found && styles.quiet)}>
          {count}
        </span>
        <Button
          iconOnly
          icon="arrow-up"
          size="sm"
          aria-label="Previous Match"
          aria-keyshortcuts="Shift+Enter"
          disabled={!found}
          onClick={() => navigate("previous")}
        />
        <Button
          iconOnly
          icon="arrow-down"
          size="sm"
          aria-label="Next Match"
          aria-keyshortcuts="Enter"
          disabled={!found}
          onClick={() => navigate("next")}
        />
        <Button
          iconOnly
          icon="x"
          size="sm"
          aria-label="Close find"
          aria-keyshortcuts="Escape"
          onClick={close}
        />
      </div>
      {showReplace && (
        <ReplaceRow
          value={replaceText}
          found={found}
          focusOnMount={query.text !== ""}
          onChange={setReplaceText}
          onReplace={replaceCurrent}
          onReplaceAll={replaceAll}
        />
      )}
    </div>
  );
}

function ReplaceRow({
  value,
  found,
  focusOnMount,
  onChange,
  onReplace,
  onReplaceAll,
}: {
  readonly value: string;
  readonly found: boolean;
  readonly focusOnMount: boolean;
  readonly onChange: (value: string) => void;
  readonly onReplace: () => void;
  readonly onReplaceAll: () => void;
}): ReactElement {
  const inputRef = useRef<HTMLInputElement>(null);

  useMountEffect(() => {
    if (!focusOnMount) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  });

  return (
    <>
      <span {...props(styles.replaceSpacer)} />
      <InputGroup>
        <Input
          ref={inputRef}
          type="text"
          autoComplete="off"
          spellCheck={false}
          aria-label="Replace"
          placeholder="Replace"
          value={value}
          onValueChange={onChange}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();

            if (event.metaKey || event.ctrlKey) onReplaceAll();
            else onReplace();
          }}
        />
      </InputGroup>
      <div {...props(styles.actions)}>
        <Button size="sm" disabled={!found} onClick={onReplace}>
          Replace
        </Button>
        <Button size="sm" disabled={!found} onClick={onReplaceAll}>
          Replace All
        </Button>
      </div>
    </>
  );
}

const styles = create({
  widget: {
    position: "absolute",
    insetBlockStart: space.s2,
    insetInlineEnd: space.s4,
    zIndex: layer.workbench,
    display: "grid",
    gridTemplateColumns: "auto minmax(0, 1fr) auto",
    alignItems: "center",
    columnGap: space.s1,
    rowGap: space.s1,
    width: `min(440px, calc(100% - 2 * ${space.s4}))`,
    padding: space.s1,
  },
  options: {
    display: "flex",
    alignItems: "center",
    gap: space.px,
    marginInlineEnd: `calc(-1 * ${space.s1})`,
  },
  actions: {
    display: "flex",
    alignItems: "center",
    gap: space.px,
  },
  count: {
    minWidth: `calc(${targetSize.min} * 2.5)`,
    paddingInline: space.s1,
    color: role.contentSecondary,
    fontVariantNumeric: "tabular-nums",
    whiteSpace: "nowrap",
    textAlign: "end",
  },
  quiet: { color: role.contentTertiary },
  replaceSpacer: { gridColumn: 1 },
});
