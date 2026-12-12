import { createContext, use, useState, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import type { StyleProp, ViewStyle } from "react-native";
import { HeaderHeightContext } from "expo-router/react-navigation";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { EdgeInsets } from "react-native-safe-area-context";
import { css, html } from "react-strict-dom";
import { BottomFade } from "./bottom-fade.tsx";
import { KeyboardDock } from "./keyboard.tsx";
import { sizes, space, useTheme } from "./theme.ts";

/** Where content stops short of a screen edge: the screen gutter, a sheet's inset or the text column. */
type InsetStop = "screen" | "sheet" | "text" | "composer";

const READING_WIDTH = 768;

/**
 * The width of the pane a screen is in, set by the workspace while the Inbox sits beside the chat.
 * `undefined` means the whole window.
 */
export const PaneWidth = createContext<number | undefined>(undefined);

/**
 * The physical window space reserved below the current scene by persistent outer chrome (such as
 * the bottom navigation tray plus physical bottom safe area). Zero outside tab scenes and inside
 * sheets or modals.
 */
export const BottomChrome = createContext(0);

/** Alias for `BottomChrome` kept for callers migrating from the previous name. */
export const ViewportBottomOffset = BottomChrome;

/**
 * How tall the composer or bar docked inside the current screen is, including any local bottom
 * safe-area padding it carries, so scrollable content beneath it clears the dock cleanly.
 */
export const DockHeight = createContext(0);

const ColumnMargin = createContext(0);

export interface ScreenInsets {
  /** True physical window safe area insets. Never poisoned by outer chrome. */
  readonly safe: EdgeInsets;
  /** Native stack header height (`0` when header is hidden or outside a stack). */
  readonly header: number;
  /** Top inset to clear the navigation bar or status bar. */
  readonly top: number;
  /** Local bottom safe area remaining inside this scene's viewport (`0` when `BottomChrome > 0`). */
  readonly bottom: number;
  /** Space reserved beneath this scene by outer chrome (`HomeTray` + physical bottom safe area). */
  readonly bottomChrome: number;
  /** Measured height of an overlay dock inside this screen. */
  readonly dock: number;
  /** Bottom clearance for scrollable content (`max(bottom, dock)`). */
  readonly contentBottom: number;
  /** Distance from the physical window bottom to this scene's bottom dock (`BottomChrome || safe.bottom`). */
  readonly keyboardOffset: number;
  /** Horizontal safe area insets when the scene spans the whole window. */
  readonly left: number;
  readonly right: number;
}

/**
 * Single source of truth for vertical & horizontal screen geometry: physical safe area, native
 * stack header height, persistent outer bottom chrome, overlay dock height, and keyboard offset.
 */
export function useScreenInsets(): ScreenInsets {
  const safe = useSafeAreaInsets();
  const rawHeader: unknown = use(HeaderHeightContext);
  const header = typeof rawHeader === "number" ? rawHeader : 0;
  const bottomChrome = use(BottomChrome);
  const dock = use(DockHeight);
  const pane = use(PaneWidth);
  const bottom = bottomChrome > 0 ? 0 : safe.bottom;
  const keyboardOffset = bottomChrome > 0 ? bottomChrome : safe.bottom;

  return {
    safe,
    header,
    top: header > 0 ? header : safe.top,
    bottom,
    bottomChrome,
    dock,
    contentBottom: Math.max(bottom, dock),
    keyboardOffset,
    left: pane === undefined ? safe.left : 0,
    right: pane === undefined ? safe.right : 0,
  };
}

/** Distance from the physical window bottom to this scene's bottom edge. */
export function useWindowBottomInset(): number {
  return useScreenInsets().keyboardOffset;
}

/**
 * Resets outer pane, bottom-chrome, dock, and column contexts for sheets and full-screen modals
 * that present over the window instead of inside a tab viewport or split pane.
 */
export function LayoutModalBoundary({ children }: { children: ReactNode }) {
  return (
    <BottomChrome value={0}>
      <DockHeight value={0}>
        <PaneWidth value={undefined}>
          <ColumnMargin value={0}>{children}</ColumnMargin>
        </PaneWidth>
      </DockHeight>
    </BottomChrome>
  );
}

interface HeightBox {
  readonly subscribe: (listener: () => void) => () => void;
  readonly read: () => number;
  readonly write: (next: number) => void;
}

function createHeightBox(initial: number): HeightBox {
  let current = initial;
  const listeners = new Set<() => void>();

  return {
    subscribe: (listener) => {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
    read: () => current,
    write: (next) => {
      const rounded = Math.max(0, Math.round(next));

      if (rounded === current) return;
      current = rounded;
      for (const listener of listeners) listener();
    },
  };
}

function DockBody({ box, children }: { box: HeightBox; children: ReactNode }) {
  const height = useSyncExternalStore(box.subscribe, box.read, box.read);

  return <DockHeight value={height}>{children}</DockHeight>;
}

/**
 * Unified page container for React Native screens.
 *
 * Cleanly separates top navigation clearance, local bottom safe area, reading column width, and an
 * optional bottom dock (floating overlay or flex footer) with clamped keyboard tracking. Overlay
 * dock height updates propagate only to the body subtree via `DockHeight` so measuring the dock
 * never re-renders the `KeyboardDock` wrapper during a keyboard animation.
 */
export function Screen({
  top = "inset",
  bottom,
  centered = false,
  readingColumn = false,
  background = "paper",
  dock,
  dockMode = "overlay",
  dockKeyboard = false,
  dockKeyboardEnabled = true,
  dockColumn = false,
  initialDockHeight = 0,
  children,
}: {
  /** `"inset"` pads below header/status bar; `"under-header"` lets scroll views go behind the bar; `"none"` is full-bleed. */
  top?: "inset" | "under-header" | "none";
  /** `"inset"` applies remaining local bottom safe area; defaults to `"inset"` when no dock is passed. */
  bottom?: "inset" | "none";
  /** Vertically centres static/empty-state content inside the safe region. */
  centered?: boolean;
  /** Constrains `Inset` / `Bar` descendants to the 768pt reading column. */
  readingColumn?: boolean;
  /** Screen canvas fill. Use `"transparent"` for nested containers whose parent already owns the fill. */
  background?: "paper" | "transparent";
  /** Optional bottom chrome (composer, subagent bar, action footer). */
  dock?: ReactNode;
  /** `"overlay"` floats above scrollable content and reports its measured height via `DockHeight`; `"flow"` sits below the body in flex order. */
  dockMode?: "overlay" | "flow";
  /** Moves the dock above the software keyboard using clamped `KeyboardDock`. */
  dockKeyboard?: boolean;
  /** Gates keyboard lift when the screen is inactive or covered. */
  dockKeyboardEnabled?: boolean;
  /** Wraps the dock in `DockColumn` (768pt max width on wide panes). */
  dockColumn?: boolean;
  /** Initial `DockHeight` before the first `onLayout`, avoiding a first-frame clearance jump. */
  initialDockHeight?: number;
  children: ReactNode;
}) {
  const theme = useTheme();
  const insets = useScreenInsets();
  const [dockBox] = useState(() => createHeightBox(initialDockHeight));
  const applyBottom = (bottom ?? (dock === undefined ? "inset" : "none")) === "inset";
  const bodyContent = readingColumn ? <ReadingColumn>{children}</ReadingColumn> : children;

  const bodyPadding: ViewStyle = {
    paddingTop: top === "inset" ? insets.top : 0,
    paddingBottom: applyBottom ? insets.bottom : 0,
  };

  const wrappedDock =
    dock === undefined ? null : (
      <View
        pointerEvents="box-none"
        style={{ paddingBottom: insets.bottom }}
        onLayout={
          dockMode === "overlay"
            ? (event) => dockBox.write(event.nativeEvent.layout.height)
            : undefined
        }
      >
        {dockColumn ? <DockColumn>{dock}</DockColumn> : dock}
      </View>
    );

  const renderedDock =
    wrappedDock === null ? null : dockKeyboard ? (
      <KeyboardDock
        bottomInset={insets.keyboardOffset}
        enabled={dockKeyboardEnabled}
        style={dockMode === "overlay" ? screenFrame.overlayDock : undefined}
      >
        {dockMode === "overlay" ? <BottomFade docked /> : null}
        {wrappedDock}
      </KeyboardDock>
    ) : (
      <View
        pointerEvents="box-none"
        style={dockMode === "overlay" ? screenFrame.overlayDock : undefined}
      >
        {wrappedDock}
      </View>
    );

  const body = (
    <View style={[screenFrame.body, bodyPadding, centered && screenFrame.centered]}>
      {bodyContent}
    </View>
  );

  return (
    <View
      style={[
        screenFrame.root,
        background === "paper" ? { backgroundColor: theme.paper } : undefined,
      ]}
    >
      {dock !== undefined && dockMode === "overlay" ? (
        <DockBody box={dockBox}>{body}</DockBody>
      ) : (
        body
      )}
      {renderedDock}
    </View>
  );
}

/**
 * Shared scroll container props derived from `useScreenInsets()`, guaranteeing consistent top
 * header clearance, bottom dock/safe-area clearance, scroll indicator insets, and `flexGrow: 1`
 * centering across `ScrollView` and `LegendList`.
 */
export function useScrollLayout({
  header = "padding",
  extraTop = 0,
  extraBottom = 0,
  fill = true,
}: {
  /** `"padding"` uses explicit `insets.top` padding (for custom scroll offset math); `"automatic"` lets UIKit adjust insets natively (for `Stack.SearchBar` and native sheets). */
  header?: "automatic" | "padding";
  extraTop?: number;
  extraBottom?: number;
  fill?: boolean;
} = {}) {
  const insets = useScreenInsets();

  if (header === "automatic") {
    const paddingBottom = Math.max(0, insets.dock - insets.bottom) + extraBottom;

    return {
      insets,
      contentInsetAdjustmentBehavior: "automatic" as const,
      automaticallyAdjustsScrollIndicatorInsets: true,
      contentContainerStyle: {
        ...(fill ? { flexGrow: 1 } : {}),
        ...(extraTop > 0 ? { paddingTop: extraTop } : {}),
        ...(paddingBottom > 0 ? { paddingBottom } : {}),
      } satisfies ViewStyle,
      scrollIndicatorInsets: insets.dock > 0 ? { bottom: insets.dock } : undefined,
    };
  }

  return {
    insets,
    contentInsetAdjustmentBehavior: "never" as const,
    automaticallyAdjustsScrollIndicatorInsets: false,
    contentContainerStyle: {
      ...(fill ? { flexGrow: 1 } : {}),
      paddingTop: insets.top + extraTop,
      paddingBottom: insets.contentBottom + extraBottom,
    } satisfies ViewStyle,
    scrollIndicatorInsets: {
      top: insets.top,
      bottom: insets.contentBottom,
    },
  };
}

export function useReadingColumn(): { width: number; margin: number } {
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

/** Centres a dock, such as the composer's, on the reading column of a wide pane. */
export function DockColumn({ children }: { children: ReactNode }) {
  const width = useReadingColumn().width;

  return (
    <View pointerEvents="box-none" style={[screenFrame.dockColumn, { maxWidth: width }]}>
      {children}
    </View>
  );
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
  const { left, right } = useScreenInsets();
  const safeStart = Math.max(column, left);
  const safeEnd = Math.max(column, right);

  return (
    <html.div
      style={[
        styles.inset,
        starts[start],
        ends[end],
        alignments[align],
        safeStart > 0 && styles.marginStart(safeStart),
        safeEnd > 0 && styles.marginEnd(safeEnd),
      ]}
    >
      {children}
    </html.div>
  );
}

/** A horizontal run of controls at the screen gutter. Passes touches through transparent gaps. */
export function Bar({
  justify = "start",
  align = "center",
  inset = "screen",
  style,
  children,
}: {
  inset?: "screen" | "composer";
  justify?: "start" | "between" | "end";
  align?: "center" | "end";
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const column = use(ColumnMargin);
  const { left, right } = useScreenInsets();
  const safeStart = Math.max(column, left);
  const safeEnd = Math.max(column, right);
  const horizontal = inset === "composer" ? space.turn : space.gutter;

  return (
    <View
      pointerEvents="box-none"
      style={[
        barFrame.base,
        {
          paddingLeft: horizontal + safeStart,
          paddingRight: horizontal + safeEnd,
          justifyContent:
            justify === "between" ? "space-between" : justify === "end" ? "flex-end" : "flex-start",
          alignItems: align === "end" ? "flex-end" : "center",
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

const screenFrame = StyleSheet.create({
  root: { flex: 1 },
  body: { flex: 1 },
  centered: { justifyContent: "center" },
  overlayDock: { position: "absolute", left: 0, right: 0, bottom: 0, zIndex: 1 },
  dockColumn: { alignSelf: "center", width: "100%" },
});

const barFrame = StyleSheet.create({
  base: {
    flexDirection: "row",
    alignSelf: "stretch",
    gap: space.control,
    paddingVertical: space.control,
  },
});

const styles = css.create({
  inset: { display: "flex", flexDirection: "column", alignSelf: "stretch", minWidth: 0 },
  marginStart: (margin: number) => ({ marginInlineStart: margin }),
  marginEnd: (margin: number) => ({ marginInlineEnd: margin }),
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
