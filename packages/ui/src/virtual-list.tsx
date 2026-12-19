import { create, props } from "@stylexjs/stylex";
import { useRef, useState } from "react";
import type { Key, ReactElement, ReactNode } from "react";

import { ScrollArea } from "./scroll-area.tsx";
import type { ScrollAreaProps } from "./scroll-area.tsx";
import { useMountEffect } from "./use-mount-effect.ts";

const OVERSCAN = 8;

const styles = create({
  rows: (height: number) => ({ position: "relative", height }),
  row: (offset: number) => ({
    position: "absolute",
    insetInline: 0,
    top: 0,
    transform: `translateY(${String(offset)}px)`,
  }),
});

/** The props of {@linkcode VirtualList}: a `ScrollArea`'s props, the items and how to draw each. */
export type VirtualListProps<Item> = Omit<ScrollAreaProps, "children" | "render"> & {
  /** Every item in the list, in order, including those out of view. */
  readonly items: readonly Item[];
  /** A key that stays the same for an item as the list changes, such as its path. */
  readonly getItemKey: (item: Item, index: number) => Key;
  /** Draws one row. Every row must be the same height. */
  readonly renderItem: (item: Item, index: number) => ReactNode;
};

/**
 * A scrolling list that draws only the rows in view, for lists that can run to thousands of rows,
 * such as the files in a folder. Every row must be the same height, which it measures from the
 * first one it draws.
 */
export function VirtualList<Item>({
  items,
  getItemKey,
  renderItem,
  onScroll,
  onFocus,
  onBlur,
  ...rest
}: VirtualListProps<Item>): ReactElement {
  const port = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, height: 0 });
  const [rowHeight, setRowHeight] = useState(0);
  const [focused, setFocused] = useState<number>();
  const count = items.length;

  useMountEffect(() => {
    const element = port.current;

    if (element === null) return undefined;
    const observer = new ResizeObserver(() =>
      setView({ top: element.scrollTop, height: element.clientHeight }),
    );

    observer.observe(element);

    return () => observer.disconnect();
  });

  const top = Math.min(view.top, Math.max(0, count * rowHeight - view.height));
  const start = rowHeight === 0 ? 0 : Math.max(0, Math.floor(top / rowHeight) - OVERSCAN);
  const end =
    rowHeight === 0
      ? Math.min(count, 1)
      : Math.min(count, Math.ceil((top + view.height) / rowHeight) + OVERSCAN);
  const shown = Array.from({ length: Math.max(0, end - start) }, (_, offset) => start + offset);

  if (focused !== undefined && focused < count && (focused < start || focused >= end)) {
    shown.push(focused);
  }

  return (
    <ScrollArea
      role="list"
      {...rest}
      ref={port}
      onScroll={(event) => {
        setView({ top: event.currentTarget.scrollTop, height: event.currentTarget.clientHeight });
        onScroll?.(event);
      }}
      onFocus={(event) => {
        const row = event.target.closest<HTMLElement>("[data-index]");

        if (row !== null) setFocused(Number(row.dataset.index));
        onFocus?.(event);
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(undefined);
        onBlur?.(event);
      }}
    >
      <div {...props(styles.rows(count * rowHeight))}>
        {shown.map((index) => {
          const item = items[index];

          return (
            <div
              key={getItemKey(item, index)}
              role="listitem"
              aria-setsize={count}
              aria-posinset={index + 1}
              data-index={index}
              ref={
                index === start
                  ? (element) => {
                      if (element !== null && element.offsetHeight !== rowHeight) {
                        setRowHeight(element.offsetHeight);
                      }
                    }
                  : undefined
              }
              {...props(styles.row(index * rowHeight))}
            >
              {renderItem(item, index)}
            </div>
          );
        })}
      </div>
    </ScrollArea>
  );
}
