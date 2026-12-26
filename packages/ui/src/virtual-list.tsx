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

export type VirtualListProps<Item> = Omit<ScrollAreaProps, "children" | "render"> & {
  readonly items: readonly Item[];
  /** A key that stays the same for an item as the list changes, such as its path. */
  readonly getItemKey: (item: Item, index: number) => Key;
  /** Every row must be the same height. */
  readonly renderItem: (item: Item, index: number) => ReactNode;
};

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
  const [focused, setFocused] = useState<Key>();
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

  const kept =
    focused === undefined
      ? -1
      : items.findIndex((item, index) => getItemKey(item, index) === focused);

  if (kept >= 0 && (kept < start || kept >= end)) shown.push(kept);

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

        if (row !== null) {
          const index = Number(row.dataset.index);

          setFocused(getItemKey(items[index], index));
        }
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
