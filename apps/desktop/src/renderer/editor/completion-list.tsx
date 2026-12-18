import { create, props } from "@stylexjs/stylex";
import { useLayoutEffect, useRef, useState } from "react";
import type { ReactElement, SyntheticEvent } from "react";
import { MENU_COLLISION } from "@nyte-ai/ui/menu";
import { Popover } from "@nyte-ai/ui/popover";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { radius, row, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { Prose } from "../shared/prose.tsx";
import type { RankedCompletion } from "./completion.ts";
import { SymbolKindGlyph } from "@nyte-ai/ui/editor/symbol-kind";
import { resolveHeight } from "../workbench/tree-theme.ts";
import type { CompletionItem } from "./language-types.ts";
import type { CompletionPopup } from "./use-completion.ts";

const VISIBLE_ROWS = 12;

const OVERSCAN = 8;

export function CompletionList({
  popup,
  detail,
  onPick,
  onClose,
}: {
  readonly popup: CompletionPopup;
  readonly detail: CompletionItem | undefined;
  readonly onPick: (index: number) => void;
  readonly onClose: () => void;
}): ReactElement {
  const viewport = useRef<HTMLDivElement>(null);
  const [rowHeight] = useState(() => resolveHeight(row.heightMd));
  const [scrollTop, setScrollTop] = useState(0);
  const count = popup.ranked.length;
  const anchor = { getBoundingClientRect: () => popup.anchor };
  const first = Math.max(0, Math.floor(scrollTop / rowHeight) - OVERSCAN);
  const last = Math.min(count, Math.ceil(scrollTop / rowHeight) + VISIBLE_ROWS + OVERSCAN);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- keeps the selected row inside the list's window as the keys move it
  useLayoutEffect(() => {
    const list = viewport.current;

    if (list === null || count === 0) return;
    const top = popup.selected * rowHeight;

    if (top < list.scrollTop) list.scrollTop = top;
    else if (top + rowHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = top + rowHeight - list.clientHeight;
    }
  }, [rowHeight, popup.selected, popup.ranked, count]);

  const hold = (event: SyntheticEvent): void => {
    event.preventDefault();
    event.stopPropagation();
  };

  const shown =
    detail !== undefined && (detail.type !== "" || detail.documentation !== "")
      ? detail
      : undefined;

  return (
    <Popover.Root open modal={false} onOpenChange={(open) => !open && onClose()}>
      <Popover.Portal>
        <Popover.Positioner
          anchor={anchor}
          side="bottom"
          align="start"
          sideOffset={2}
          collisionAvoidance={MENU_COLLISION}
        >
          <Popover.Popup
            initialFocus={false}
            xstyle={[styles.popup, shown !== undefined && styles.withDetail]}
            onMouseDown={hold}
            onContextMenu={hold}
            onAuxClick={hold}
            onPointerDown={(event) => event.stopPropagation()}
            onWheel={(event) => event.stopPropagation()}
          >
            {count === 0 ? (
              <div role="status" {...props(text.sm, styles.empty)}>
                No suggestions
              </div>
            ) : (
              <div
                ref={viewport}
                role="listbox"
                aria-label="Suggestions"
                {...props(styles.list(Math.min(count, VISIBLE_ROWS) * rowHeight))}
                onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
              >
                <div {...props(styles.rows(count * rowHeight))}>
                  {popup.ranked.slice(first, last).map((found, offset) => {
                    const index = first + offset;

                    return (
                      <CompletionRow
                        key={index}
                        ranked={found}
                        selected={index === popup.selected}
                        offset={index * rowHeight}
                        position={index + 1}
                        count={count}
                        onPick={() => onPick(index)}
                      />
                    );
                  })}
                </div>
              </div>
            )}
            {shown !== undefined && (
              <div {...props(hairline.inlineStart, styles.detail)}>
                {shown.type !== "" && (
                  <div {...props(text.code, styles.signature)}>{shown.type}</div>
                )}
                {shown.documentation !== "" && <Prose markdown={shown.documentation} />}
              </div>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

function CompletionRow({
  ranked,
  selected,
  offset,
  position,
  count,
  onPick,
}: {
  readonly ranked: RankedCompletion;
  readonly selected: boolean;
  readonly offset: number;
  readonly position: number;
  readonly count: number;
  readonly onPick: () => void;
}): ReactElement {
  const item = ranked.item;
  const matched = new Set(ranked.matches);

  const parts = item.label
    .split("")
    .reduce<{ text: string; matched: boolean }[]>((found, character, index) => {
      const last = found.at(-1);
      const hit = matched.has(index);

      if (last !== undefined && last.matched === hit) last.text += character;
      else found.push({ text: character, matched: hit });

      return found;
    }, []);

  return (
    <div
      role="option"
      aria-selected={selected}
      aria-posinset={position}
      aria-setsize={count}
      {...props(text.code, styles.row, styles.offset(offset), selected && styles.selected)}
      onClick={onPick}
    >
      <SymbolKindGlyph kind={item.kind} />
      <span {...props(truncate, styles.label, item.deprecated && styles.deprecated)}>
        {parts.map((part, index) => (
          // oxlint-disable-next-line react/no-array-index-key -- the pieces of one label, split by the match, are known by their place
          <span key={index} {...props(part.matched && styles.match)}>
            {part.text}
          </span>
        ))}
        <span {...props(styles.tail)}>{item.tail}</span>
      </span>
      {selected && <span {...props(truncate, styles.type)}>{item.type}</span>}
    </div>
  );
}

const styles = create({
  popup: {
    display: "flex",
    alignItems: "flex-start",
    width: "min(480px, var(--available-width))",
    padding: 0,
  },
  withDetail: { width: "min(640px, var(--available-width))" },
  list: (height: number) => ({
    flex: "1 1 0",
    minWidth: 0,
    height,
    padding: space.s1,
    boxSizing: "content-box",
    overflowY: "auto",
    overscrollBehavior: "contain",
  }),
  rows: (height: number) => ({ position: "relative", height }),
  row: {
    position: "absolute",
    insetInline: 0,
    insetBlockStart: 0,
    display: "flex",
    alignItems: "center",
    gap: space.s1_5,
    height: row.heightMd,
    paddingInline: space.s1_5,
    borderRadius: radius.control,
    color: role.contentPrimary,
    cursor: "default",
    userSelect: "none",
  },
  offset: (pixels: number) => ({ transform: `translateY(${String(pixels)}px)` }),
  selected: { backgroundColor: role.fillSecondary },
  label: { flex: "1 1 auto", minWidth: 0 },
  deprecated: { textDecorationLine: "line-through" },
  match: { color: role.contentAccent },
  tail: { color: role.contentTertiary },
  type: {
    flex: "0 1 auto",
    minWidth: 0,
    maxWidth: "50%",
    color: role.contentTertiary,
  },
  empty: { paddingBlock: space.s2, paddingInline: space.s3, color: role.contentSecondary },
  detail: {
    display: "flex",
    flexDirection: "column",
    flex: "0 0 280px",
    alignSelf: "stretch",
    gap: space.s1,
    maxHeight: "min(320px, var(--available-height))",
    overflowY: "auto",
    overscrollBehavior: "contain",
    paddingBlock: space.s2,
    paddingInline: space.s3,
  },
  signature: {
    color: role.contentSecondary,
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
  },
});
