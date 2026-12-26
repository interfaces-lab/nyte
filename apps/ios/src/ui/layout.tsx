import { createContext, use, useState, useSyncExternalStore } from "react";
import type { ReactNode, Ref } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import type { StyleProp, ViewInstance, ViewProps, ViewStyle } from "react-native";
import { HeaderHeightContext } from "expo-router/react-navigation";
import { useKeyboardState } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { EdgeInsets } from "react-native-safe-area-context";
import { css, html } from "react-strict-dom";
import { ScrollEdgeView } from "../../modules/nyte-native/src/scroll-edge.ts";
import { useReduceTransparency } from "./glass.tsx";
import { dockTranslateY } from "./keyboard-math.ts";
import { KeyboardDock } from "./keyboard.tsx";
import { sizes, space, useTheme } from "./theme.ts";

type InsetStop = "screen" | "sheet" | "text" | "composer";

const READING_WIDTH = 768;

export const BottomChrome = createContext(0);

const DockHeight = createContext(0);

const ColumnMargin = createContext(0);

const PageColor = createContext<string | undefined>(undefined);

export interface ScreenInsets {
  readonly safe: EdgeInsets;
  readonly header: number;
  readonly top: number;
  readonly bottom: number;
  readonly dock: number;
  readonly contentBottom: number;
  readonly left: number;
  readonly right: number;
}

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

function DockBody({
  box,
  bottomInset,
  rides,
  children,
}: {
  box: HeightBox;
  bottomInset: number;
  rides: boolean;
  children: ReactNode;
}) {
  const height = useSyncExternalStore(box.subscribe, box.read, box.read);
  const keyboard = useKeyboardState((state) => state.height);

  return (
    <DockHeight value={height - dockTranslateY(keyboard, bottomInset, rides)}>
      {children}
    </DockHeight>
  );
}

export function Screen({
  top = "inset",
  bottom,
  centered = false,
  readingColumn = false,
  background = "paper",
  page,
  dock,
  dockKeyboard = false,
  dockKeyboardEnabled = true,
  dockColumn = false,
  initialDockHeight = 0,
  children,
}: {
  top?: "inset" | "under-header" | "none";
  bottom?: "inset" | "none";
  centered?: boolean;
  readingColumn?: boolean;
  background?: "paper" | "grouped" | "transparent";
  page?: "paper" | "grouped";
  dock?: ReactNode;
  dockKeyboard?: boolean;
  dockKeyboardEnabled?: boolean;
  dockColumn?: boolean;
  initialDockHeight?: number;
  children: ReactNode;
}) {
  const theme = useTheme();
  const insets = useScreenInsets();
  const [dockBox] = useState(() =>
    createHeightBox(initialDockHeight > 0 ? initialDockHeight + insets.bottom : 0),
  );
  const applyBottom = (bottom ?? (dock === undefined ? "inset" : "none")) === "inset";
  const bodyContent = readingColumn ? <ReadingColumn>{children}</ReadingColumn> : children;

  const bodyPadding: ViewStyle = {
    paddingTop: top === "inset" ? insets.top : 0,
    paddingBottom: applyBottom ? insets.bottom : 0,
  };

  const dockInner = dockColumn ? <DockColumn>{dock}</DockColumn> : dock;

  const wrappedDock =
    dock === undefined ? null : (
      <OverlayDockSurface onLayout={(event) => dockBox.write(event.nativeEvent.layout.height)}>
        {dockInner}
      </OverlayDockSurface>
    );

  const renderedDock =
    wrappedDock === null ? null : dockKeyboard ? (
      <KeyboardDock
        bottomInset={insets.bottom}
        enabled={dockKeyboardEnabled}
        style={screenFrame.overlayDock}
      >
        {wrappedDock}
      </KeyboardDock>
    ) : (
      <View pointerEvents="box-none" style={screenFrame.overlayDock}>
        {wrappedDock}
      </View>
    );

  const body = (
    <View style={[screenFrame.body, bodyPadding, centered && screenFrame.centered]}>
      {bodyContent}
    </View>
  );

  const grouped = (page ?? background) === "grouped";
  const pageColor = grouped ? theme.groupedPage : theme.paper;

  return (
    <PageColor value={pageColor}>
      <View
        style={[
          screenFrame.root,
          background === "transparent" ? undefined : { backgroundColor: pageColor },
        ]}
      >
        {dock === undefined ? (
          body
        ) : (
          <DockBody
            box={dockBox}
            bottomInset={insets.bottom}
            rides={dockKeyboard && dockKeyboardEnabled}
          >
            {body}
          </DockBody>
        )}
        {renderedDock}
      </View>
    </PageColor>
  );
}

// WARNING: the system adds automatic insets outside the content, so content grown to the frame always scrolls by them. Only the padding form fills the screen.
export function useScrollLayout({
  header = "padding",
  extraTop = 0,
  extraBottom = 0,
}: {
  header?: "automatic" | "padding";
  extraTop?: number;
  extraBottom?: number;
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
      flexGrow: 1,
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

export function ReadingColumn({ children }: { children: ReactNode }) {
  return <ColumnMargin value={useReadingColumn().margin}>{children}</ColumnMargin>;
}

export function WholeWindow({ children }: { children: ReactNode }) {
  return <ColumnMargin value={0}>{children}</ColumnMargin>;
}

export function DockColumn({ children }: { children: ReactNode }) {
  const width = useReadingColumn().width;

  return (
    <View pointerEvents="box-none" style={[screenFrame.dockColumn, { maxWidth: width }]}>
      {children}
    </View>
  );
}

export function OverlayDockSurface({
  ref,
  onLayout,
  children,
}: {
  ref?: Ref<ViewInstance>;
  onLayout?: ViewProps["onLayout"];
  children: ReactNode;
}) {
  const theme = useTheme();
  const paper = use(PageColor) ?? theme.paper;
  const opaque = useReduceTransparency();
  const { bottom } = useScreenInsets();

  // WARNING: keep one tree for both settings. Another one remounts the composer, which drops the keyboard and its state.
  return (
    <ScrollEdgeView edge="bottom" effect={!opaque} pointerEvents="box-none">
      <View
        ref={ref}
        pointerEvents="box-none"
        style={{ paddingBottom: bottom }}
        onLayout={onLayout}
      >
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
    </ScrollEdgeView>
  );
}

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

export function Bar({
  justify = "start",
  align = "center",
  style,
  children,
}: {
  justify?: "start" | "between" | "end";
  align?: "center" | "end";
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const column = use(ColumnMargin);
  const { left, right } = useScreenInsets();
  const safeStart = Math.max(column, left);
  const safeEnd = Math.max(column, right);

  return (
    <View
      pointerEvents="box-none"
      style={[
        barFrame.base,
        {
          paddingLeft: space.gutter + safeStart,
          paddingRight: space.gutter + safeEnd,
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
    flexWrap: "wrap",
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
