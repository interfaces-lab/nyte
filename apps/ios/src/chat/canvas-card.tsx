import { useState } from "react";
import { Keyboard, View, useWindowDimensions } from "react-native";
import { router, useFocusEffect, useIsFocused } from "expo-router";
import { css, html } from "react-strict-dom";
import { CANVAS_RUNTIME, canvasStartHeight } from "@nyte-ai/plugin/canvas/protocol";
import { Glyph } from "../ui/glyph.tsx";
import { Inset } from "../ui/layout.tsx";
import { opacities, radii, sizes, space, textStyles, tokens } from "../ui/theme.ts";
import { useActiveChat } from "./active-chat.tsx";
import { CanvasWebView } from "./canvas-web-view.tsx";
import type { CanvasFit } from "./canvas-web-view.tsx";
import type { TranscriptRow } from "./transcript.ts";

/**
 * A canvas the agent drew, live inside the transcript. While its full screen covers the chat, the
 * card keeps its height and lets its web view go.
 */
export function CanvasCard({ row }: { row: Extract<TranscriptRow, { kind: "canvas" }> }) {
  const active = useActiveChat();
  const focused = useIsFocused();
  const [expanded, setExpanded] = useState(false);
  const windowWidth = useWindowDimensions().width;
  const [width, setWidth] = useState<number>();
  const [fit, setFit] = useState<CanvasFit>();
  const height = fit?.height ?? canvasStartHeight(row, width ?? windowWidth);

  useFocusEffect(() => setExpanded(false));

  const openFullScreen = () => {
    Keyboard.dismiss();
    setExpanded(true);
    router.push({
      pathname: "/canvas/[id]",
      params: { id: active.session, part: row.part, head: active.head },
    });
  };

  return (
    <Inset>
      <html.div style={styles.card}>
        <html.div style={styles.header}>
          <Glyph name="rectangle.3.group.fill" size="chip" />
          <html.span style={[textStyles.meta, styles.title]}>{row.title}</html.span>
          {row.runtime > CANVAS_RUNTIME ? null : (
            <html.button
              aria-label="Open Full Screen"
              onClick={openFullScreen}
              style={styles.expand}
            >
              <Glyph name="arrow.up.left.and.arrow.down.right" size="chip" />
            </html.button>
          )}
        </html.div>
        <View onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
          {expanded && !focused ? (
            <View style={{ height }} />
          ) : (
            <CanvasWebView
              canvas={row}
              size={{ height, scrolls: fit?.scrolls ?? false }}
              onResize={setFit}
              onReport={(message) => active.actions.report(row.part, message)}
            />
          )}
        </View>
      </html.div>
    </Inset>
  );
}

const styles = css.create({
  card: {
    display: "flex",
    flexDirection: "column",
    borderRadius: radii.code,
    borderCurve: "continuous",
    borderWidth: sizes.hairline,
    borderStyle: "solid",
    borderColor: tokens.divider,
    backgroundColor: tokens.paper,
    overflow: "hidden",
  },
  header: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.control,
    minHeight: sizes.target,
    paddingInlineStart: space.slot,
  },
  title: { flexGrow: 1, flexShrink: 1, minWidth: 0, lineClamp: 1, textAlign: "start" },
  expand: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    width: sizes.target,
    height: sizes.target,
    borderWidth: 0,
    padding: 0,
    backgroundColor: "transparent",
    opacity: { default: 1, ":active": opacities.pressed },
  },
});
