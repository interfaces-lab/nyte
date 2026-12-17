import { createContext, use, useState, useSyncExternalStore } from "react";
import type { ReactNode, Ref } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import type { StyleProp, ViewInstance, ViewProps, ViewStyle } from "react-native";
import { HeaderHeightContext } from "expo-router/react-navigation";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { EdgeInsets } from "react-native-safe-area-context";
import { css, html } from "react-strict-dom";
import { ScrollEdgeView } from "../../modules/nyte-native/src/scroll-edge.ts";
import { useReduceTransparency } from "./glass.tsx";
import { KeyboardDock } from "./keyboard.tsx";
import { sizes, space, useTheme } from "./theme.ts";

type InsetStop = "screen" | "sheet" | "text" | "composer";

const READING_WIDTH = 768;

/**
 * The physical window space reserved below the current scene by persistent outer chrome (such as
 * the bottom navigation tray plus physical bottom safe area). Zero outside tab scenes and inside
 * sheets or modals.
 */
export const BottomChrome = createContext(0);

const DockHeight = createContext(0);

const ColumnMargin = createContext(0);

export interface ScreenInsets {
  /** True physical window safe area insets. Never poisoned by outer chrome. */
  readonly safe: EdgeInsets;
  /** Native stack header height (`0` when header is hidden or outside a stack). */
  readonly header: number;
  /** Top inset to clear the navigation bar or status bar. */
  readonly top: number;
  /** Bottom inset inside this scene's viewport (`BottomChrome || safe.bottom`). */
  readonly bottom: number;
  /** Measured height of an overlay dock inside this screen. */
  readonly dock: number;
  /** Bottom clearance for scrollable content (`max(bottom, dock)`). */
  readonly contentBottom: number;
  /** Horizontal safe area insets. */
  readonly left: number;
  readonly right: number;
}

/**
 * Single source of truth for vertical & horizontal screen geometry: physical safe area, native
 * stack header height, persistent outer bottom chrome, and overlay dock height.
 */
export function useScreenInsets(): ScreenInsets {
  const safe = useSafeAreaInsets();
  const rawHeader: unknown = use(HeaderHeightContext);
  const header = typeof rawHeader === "number" ? rawHeader : 0;
  const bottomChrome = use(BottomChrome);
  const dock = use(DockHeight);
  const bottom = bottomChrome > 0 ? bottomChrome : safe.bottom;

  return {
    safe,
    header,
    top: header > 0 ? header : safe.top,
    bottom,
    dock,
    contentBottom: Math.max(bottom, dock),
    left: safe.left,
    right: safe.right,
  };
}

/**
 * Resets outer bottom-chrome, dock, and column contexts for sheets and full-screen modals that
 * present over the window instead of inside a tab viewport.
 */
export function LayoutModalBoundary({ children }: { children: ReactNode }) {
  return (
    <BottomChrome value={0}>
      <DockHeight value={0}>
        <ColumnMargin value={0}>{children}</ColumnMargin>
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
  const [dockBox] = useState(() =>
    createHeightBox(
      dockMode === "overlay" && initialDockHeight > 0
        ? initialDockHeight + insets.bottom
        : initialDockHeight,
    ),
  );
  const applyBottom = (bottom ?? (dock === undefined ? "inset" : "none")) === "inset";
  const bodyContent = readingColumn ? <ReadingColumn>{children}</ReadingColumn> : children;

  const bodyPadding: ViewStyle = {
    paddingTop: top === "inset" ? insets.top : 0,
    paddingBottom: applyBottom ? insets.bottom : 0,
  };

  const dockInner = dockColumn ? <DockColumn>{dock}</DockColumn> : dock;

  const wrappedDock =
    dock === undefined ? null : dockMode === "overlay" ? (
      <OverlayDockSurface onLayout={(event) => dockBox.write(event.nativeEvent.layout.height)}>
        {dockInner}
      </OverlayDockSurface>
    ) : (
      <View pointerEvents="box-none" style={{ paddingBottom: insets.bottom }}>
        {dockInner}
      </View>
    );

  const renderedDock =
    wrappedDock === null ? null : dockKeyboard ? (
      <KeyboardDock
        bottomInset={insets.bottom}
        enabled={dockKeyboardEnabled}
        style={dockMode === "overlay" ? screenFrame.overlayDock : undefined}
      >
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
    const extraChrome = Math.max(0, insets.contentBottom - insets.safe.bottom);
    const paddingBottom = extraChrome + extraBottom;

    return {
      insets,
      contentInsetAdjustmentBehavior: "automatic" as const,
      automaticallyAdjustsScrollIndicatorInsets: true,
      contentContainerStyle: {
        ...(fill ? { flexGrow: 1 } : {}),
        ...(extraTop > 0 ? { paddingTop: extraTop } : {}),
        ...(paddingBottom > 0 ? { paddingBottom } : {}),
      } satisfies ViewStyle,
      scrollIndicatorInsets: extraChrome > 0 ? { bottom: extraChrome } : undefined,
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
  const width = Math.min(windowWidth, READING_WIDTH + space.gutter * 2);

  return { width, margin: (windowWidth - width) / 2 };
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

/** Floating dock wrapper with the bottom scroll edge, soft gradient scrim, and bottom inset. */
export function OverlayDockSurface({
  ref,
  onLayout,
  children,
}: {
  ref?: Ref<ViewInstance>;
  onLayout?: ViewProps["onLayout"];
  children: ReactNode;
}) {
  const { paper } = useTheme();
  const opaque = useReduceTransparency();
  const { bottom } = useScreenInsets();
  const content = (
    <View ref={ref} pointerEvents="box-none" style={{ paddingBottom: bottom }} onLayout={onLayout}>
      <View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          opaque
            ? { backgroundColor: paper }
            : {
                backgroundImage: `linear-gradient(180deg, ${paper}00 0%, ${paper}1A 45%, ${paper}3B 100%)`,
              },
        ]}
      />
      {children}
    </View>
  );

  return opaque ? (
    content
  ) : (
    <ScrollEdgeView edge="bottom" pointerEvents="box-none">
      {content}
    </ScrollEdgeView>
  );
}

/** The one way content meets the screen's sides. A feature never writes its own edge inset. */
export function Inset({
  start = "screen",
  end = "screen",
  align = "stretch",
  grow = false,
  children,
}: {
  start?: InsetStop;
  end?: InsetStop;
  align?: "stretch" | "start" | "center" | "end";
  /** Fills the height of its parent, a native view with that height to itself, for content with none of its own. */
  grow?: boolean;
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
        grow && styles.grow,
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
  grow: { height: "100%" },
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
