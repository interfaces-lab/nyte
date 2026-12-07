import { createContext, use } from "react";
import type { ReactNode } from "react";
import { useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { css, html } from "react-strict-dom";
import { sizes, space } from "./theme.ts";

/** Where content stops short of a screen edge: the screen gutter, a sheet's inset or the text column. */
type InsetStop = "screen" | "sheet" | "text" | "composer";

const READING_WIDTH = 768;

/**
 * The width of the pane a screen is in, set by the workspace while the Inbox sits beside the chat.
 * `undefined` means the whole window.
 */
export const PaneWidth = createContext<number | undefined>(undefined);

/** The window space reserved below the current scene, such as persistent bottom navigation. */
export const ViewportBottomOffset = createContext(0);

/** The scene's bottom safe area plus the space reserved beneath its viewport. */
export function useWindowBottomInset(): number {
  return useSafeAreaInsets().bottom + use(ViewportBottomOffset);
}

const ColumnMargin = createContext(0);

function useReadingColumn(): { width: number; margin: number } {
  const windowWidth = useWindowDimensions().width;
  const pane = use(PaneWidth) ?? windowWidth;
  const width = Math.min(pane, READING_WIDTH + space.gutter * 2);

  return { width, margin: (pane - width) / 2 };
}

/**
 * Keeps scrolling content to a 768pt reading column in a wider pane. The scroll view still spans
 * the pane, so its indicator stays at the edge; every `Inset` and `Bar` inside stands in instead.
 */
export function ReadingColumn({ children }: { children: ReactNode }) {
  return <ColumnMargin value={useReadingColumn().margin}>{children}</ColumnMargin>;
}

/** Spans the whole window again inside a reading column, for a full-screen layer opened from it. */
export function WholeWindow({ children }: { children: ReactNode }) {
  return <ColumnMargin value={0}>{children}</ColumnMargin>;
}

/**
 * How tall the composer docked at the bottom of a tab is, its home-indicator room included, so the
 * page under it can scroll its last row clear of it.
 */
export const DockHeight = createContext(0);

/** Centres a dock, such as the composer's, on the reading column of a wide pane. */
export function DockColumn({ children }: { children: ReactNode }) {
  return <html.div style={styles.dock(useReadingColumn().width)}>{children}</html.div>;
}

/** The one way content meets the screen's sides. A feature never writes its own edge inset. */
export function Inset({
  start = "screen",
  end = "screen",
  align = "stretch",
  children,
}: {
  start?: InsetStop;
  end?: InsetStop;
  align?: "stretch" | "start" | "center" | "end";
  children: ReactNode;
}) {
  const column = use(ColumnMargin);

  return (
    <html.div
      style={[
        styles.inset,
        starts[start],
        ends[end],
        alignments[align],
        column > 0 && styles.column(column),
      ]}
    >
      {children}
    </html.div>
  );
}

/** A horizontal run of controls at the screen gutter. */
export function Bar({
  justify = "start",
  align = "center",
  inset = "screen",
  children,
}: {
  inset?: "screen" | "composer";
  justify?: "start" | "between" | "end";
  align?: "center" | "end";
  children: ReactNode;
}) {
  const column = use(ColumnMargin);

  return (
    <html.div
      style={[
        styles.bar,
        inset === "composer" && styles.composerBar,
        justifications[justify],
        alignments[align],
        column > 0 && styles.column(column),
      ]}
    >
      {children}
    </html.div>
  );
}

const styles = css.create({
  inset: { display: "flex", flexDirection: "column", alignSelf: "stretch", minWidth: 0 },
  bar: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "stretch",
    gap: space.control,
    paddingInline: space.gutter,
    paddingBlock: space.control,
  },
  composerBar: { paddingInline: space.turn },
  column: (margin: number) => ({ marginInline: margin }),
  dock: (width: number) => ({
    display: "flex",
    flexDirection: "column",
    alignSelf: "center",
    width: "100%",
    maxWidth: width,
  }),
});

const starts = css.create({
  screen: { paddingInlineStart: space.gutter },
  composer: { paddingInlineStart: space.turn },
  sheet: { paddingInlineStart: space.sheet },
  text: { paddingInlineStart: sizes.textColumn },
});

const ends = css.create({
  screen: { paddingInlineEnd: space.gutter },
  composer: { paddingInlineEnd: space.turn },
  sheet: { paddingInlineEnd: space.sheet },
  text: { paddingInlineEnd: sizes.textColumn },
});

const alignments = css.create({
  stretch: { alignItems: "stretch" },
  start: { alignItems: "flex-start" },
  center: { alignItems: "center" },
  end: { alignItems: "flex-end" },
});

const justifications = css.create({
  start: { justifyContent: "flex-start" },
  between: { justifyContent: "space-between" },
  end: { justifyContent: "flex-end" },
});
