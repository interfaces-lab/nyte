import { Button } from "@nyte-ai/ui/button";
import { SymbolKindGlyph } from "@nyte-ai/ui/editor/symbol-kind";
import type { SymbolKindName } from "@nyte-ai/ui/editor/symbol-kind";
import { FileTypeIcon } from "@nyte-ai/ui/file-type-icon";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { Input } from "@nyte-ai/ui/input";
import { Row } from "@nyte-ai/ui/row";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { VirtualList } from "@nyte-ai/ui/virtual-list";
import { create, props } from "@stylexjs/stylex";
import { useLayoutEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import { useEnclosingSymbol } from "./cursors.ts";
import { baseName } from "./format.ts";
import { outlineNote, useOutlineUnavailable } from "./outline-unavailable.ts";

interface OutlineEntry {
  readonly name: string;
  readonly kind: SymbolKindName;
  readonly detail?: string;
  readonly line: number;
  readonly endLine: number;
  readonly depth: number;
}

interface OutlineProps {
  readonly path: string | undefined;
  /** Undefined until the file has answered with its symbols. */
  readonly symbols: readonly OutlineEntry[] | undefined;
  readonly cursorSlot?: string | undefined;
  readonly onSelectLine: (line: number) => void;
}

const MAX_INDENT_DEPTH = 6;
const INDENT_STEP_PX = 12;

function matchesFilter(symbol: OutlineEntry, terms: readonly string[]): boolean {
  if (terms.length === 0) return true;
  const haystack = `${symbol.name} ${symbol.detail ?? ""}`.toLowerCase();

  return terms.every((term) => haystack.includes(term));
}

export function OutlineSection({
  open,
  onToggle,
  ...outline
}: OutlineProps & {
  readonly open: boolean;
  readonly onToggle: () => void;
}): ReactElement {
  return (
    <section
      aria-label="Outline"
      {...props(styles.section, open && styles.sectionOpen, hairline.blockStart)}
    >
      <Button
        size="xs"
        variant="ghost"
        icon={open ? "chevron-down" : "chevron-right"}
        aria-expanded={open}
        xstyle={styles.sectionToggle}
        onClick={onToggle}
      >
        Outline
      </Button>
      {open && <Outline {...outline} />}
    </section>
  );
}

const NO_SYMBOLS: readonly OutlineEntry[] = [];

function Outline({
  path,
  symbols: answered,
  cursorSlot,
  onSelectLine,
}: OutlineProps): ReactElement {
  const symbols = answered ?? NO_SYMBOLS;
  const [filterState, setFilterState] = useState<{
    readonly path: string | undefined;
    readonly value: string;
  }>({ path, value: "" });

  const filter = filterState.path === path ? filterState.value : "";
  const trimmed = filter.trim().toLowerCase();
  const terms = trimmed === "" ? [] : trimmed.split(/\s+/u);
  const activeIndex = useEnclosingSymbol(cursorSlot, symbols);
  const activeSymbol = activeIndex === undefined ? undefined : symbols[activeIndex];
  const unavailable = useOutlineUnavailable(path);
  const filtered =
    terms.length === 0 ? symbols : symbols.filter((symbol) => matchesFilter(symbol, terms));
  const fileName = path === undefined ? undefined : baseName(path);

  const root = useRef<HTMLDivElement>(null);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- scrolls the virtual list to the symbol at the caret, which can be a row it has not drawn
  useLayoutEffect(() => {
    const list = root.current?.querySelector<HTMLElement>('[role="list"]');
    const index = activeSymbol === undefined ? -1 : filtered.indexOf(activeSymbol);
    const height = list?.querySelector<HTMLElement>("[data-index]")?.offsetHeight ?? 0;

    if (list == null || index < 0 || list.matches(":hover")) return;
    const top = index * height;

    if (top < list.scrollTop) list.scrollTop = top;
    else if (top + height > list.scrollTop + list.clientHeight) {
      list.scrollTop = top + height - list.clientHeight;
    }
  }, [activeSymbol, filtered]);

  if (path === undefined) {
    return (
      <div {...props(styles.root)}>
        <p {...props(text.sm, styles.empty)}>Open a file to inspect its structure.</p>
      </div>
    );
  }

  return (
    <div ref={root} {...props(styles.root)}>
      <div {...props(styles.header)}>
        <div title={path} {...props(styles.fileIdentity)}>
          <FileTypeIcon path={path} />
          <span {...props(text.sm, truncate, styles.fileName)}>{fileName}</span>
        </div>
        <span {...props(styles.count)}>{symbols.length}</span>
      </div>
      {symbols.length > 0 && (
        <div {...props(styles.controls)}>
          <Input
            size="sm"
            type="search"
            aria-label="Filter symbols"
            placeholder="Filter symbols…"
            value={filter}
            onValueChange={(value) => setFilterState({ path, value })}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
              const first = filtered[0];

              if (first === undefined) return;
              event.preventDefault();
              onSelectLine(first.line);
            }}
          />
        </div>
      )}
      {filtered.length === 0 ? (
        <p {...props(text.sm, styles.empty)}>
          {symbols.length === 0 && unavailable !== undefined
            ? outlineNote(unavailable)
            : answered === undefined
              ? "Loading symbols…"
              : "No symbols found."}
        </p>
      ) : (
        <VirtualList
          aria-label="File structure"
          xstyle={styles.list}
          items={filtered}
          getItemKey={(symbol, index) => `${symbol.name}:${String(symbol.line)}:${String(index)}`}
          renderItem={(symbol) => {
            const active = symbol === activeSymbol;
            const depth =
              terms.length === 0 ? Math.min(Math.max(symbol.depth, 0), MAX_INDENT_DEPTH) : 0;

            return (
              <Row interactive selected={active} xstyle={styles.row(depth)}>
                <Row.Primary
                  aria-label={`${symbol.name}, ${symbol.kind}, line ${String(symbol.line)}`}
                  aria-current={active ? "location" : undefined}
                  onClick={() => onSelectLine(symbol.line)}
                >
                  <Row.Leading>
                    <SymbolKindGlyph kind={symbol.kind} />
                  </Row.Leading>
                  <Row.Label>{symbol.name}</Row.Label>
                  {symbol.detail !== undefined && symbol.detail !== "" && (
                    <span {...props(truncate, styles.detail)}>{symbol.detail}</span>
                  )}
                  <Row.Meta>{symbol.line}</Row.Meta>
                </Row.Primary>
              </Row>
            );
          }}
        />
      )}
    </div>
  );
}

const styles = create({
  section: {
    display: "flex",
    flexDirection: "column",
    flexShrink: 0,
    minHeight: 0,
    padding: space.s1,
  },
  sectionOpen: {
    flex: "0 1 40%",
  },
  sectionToggle: {
    alignSelf: "flex-start",
  },
  root: {
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minHeight: 0,
    gap: space.s1_5,
    paddingBlockStart: space.s1,
  },
  header: {
    display: "flex",
    alignItems: "center",
    gap: space.s1_5,
    paddingInlineStart: space.s2,
    paddingInlineEnd: space.s5,
    flexShrink: 0,
  },
  fileIdentity: {
    display: "flex",
    alignItems: "center",
    gap: space.s1_5,
    flex: 1,
    minWidth: 0,
  },
  fileName: {
    color: role.contentPrimary,
    fontWeight: type.weightMedium,
  },
  count: {
    flexShrink: 0,
    color: role.contentTertiary,
    fontSize: type.fontSm,
    lineHeight: type.leadingSm,
    fontVariantNumeric: "tabular-nums",
  },
  controls: {
    display: "grid",
    paddingInline: space.s2,
    flexShrink: 0,
  },
  list: {
    flex: 1,
    minHeight: 0,
    paddingInline: space.s1_5,
    paddingBlockEnd: space.s2,
  },
  row: (depth: number) => ({
    paddingInlineStart: `calc(${space.s2} + ${String(depth * INDENT_STEP_PX)}px)`,
  }),
  detail: {
    maxWidth: "40%",
    color: role.contentTertiary,
    fontSize: type.fontSm,
    lineHeight: type.leadingSm,
  },
  empty: {
    margin: 0,
    paddingBlock: space.s2,
    paddingInline: space.s2_5,
    color: role.contentTertiary,
    textWrap: "pretty",
  },
});
