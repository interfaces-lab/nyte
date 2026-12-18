import { useState } from "react";
import { Keyboard, View, useWindowDimensions } from "react-native";
import { router, useFocusEffect, useIsFocused } from "expo-router";
import { css, html } from "react-strict-dom";
import { CANVAS_RUNTIME, canvasStartHeight } from "@nyte-ai/canvas/protocol";
import type { CanvasView } from "@nyte-ai/sdk/server";
import { Glyph } from "../ui/glyph.tsx";
import { Inset } from "../ui/layout.tsx";
import { opacities, radii, sizes, space, tokens } from "../ui/theme.ts";
import { useDrawnCanvas } from "./canvas-reads.ts";
import type { ChatCanvases } from "./canvas-reads.ts";
import { CanvasWebView } from "./canvas-web-view.tsx";
import type { CanvasFit } from "./canvas-web-view.tsx";
import { Text } from "@nyte-ai/ui/text";

/**
 * A canvas the agent drew, live inside the transcript, read from the server at the revision the
 * chat's `canvas.watch` names. While its full screen covers the chat, the card keeps its height
 * and lets its web view go.
 */
export function CanvasCard({ view, canvases }: { view: CanvasView; canvases: ChatCanvases }) {
  const read = useDrawnCanvas(canvases, view);
  const focused = useIsFocused();
  const [expanded, setExpanded] = useState(false);
  const windowWidth = useWindowDimensions().width;
  const [width, setWidth] = useState<number>();
  const [fit, setFit] = useState<CanvasFit>();
  const height =
    fit?.height ?? canvasStartHeight({ height: view.height ?? null }, width ?? windowWidth);

  useFocusEffect(() => setExpanded(false));

  const openFullScreen = () => {
    Keyboard.dismiss();
    setExpanded(true);
    router.push({
      pathname: "/canvas/[id]",
      params: { id: canvases.chat, canvas: view.canvas },
    });
  };

  return (
    <Inset start="composer" end="composer">
      <html.div style={styles.card}>
        <html.div style={styles.header}>
          <Glyph name="rectangle.3.group.fill" size="chip" />
          <Text size="base" tone="secondary" tabular style={styles.title}>
            {view.title}
          </Text>
          {view.runtime > CANVAS_RUNTIME ? null : (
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
          {read.kind === "failed" ? (
            <Text size="base" tone="secondary" tabular style={styles.missing}>
              This canvas couldn’t be loaded.
            </Text>
          ) : (expanded && !focused) || read.kind === "loading" ? (
            <View style={{ height }} />
          ) : (
            <CanvasWebView
              canvas={read.drawn}
              size={{ height, scrolls: fit?.scrolls ?? false }}
              onResize={setFit}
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
  missing: { paddingInline: space.slot, paddingBottom: space.slot },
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
