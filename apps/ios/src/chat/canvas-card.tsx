import { useState } from "react";
import { Keyboard, View, useWindowDimensions } from "react-native";
import { router, useFocusEffect, useIsFocused } from "expo-router";
import { css, html } from "react-strict-dom";
import { CANVAS_RUNTIME, canvasStartHeight, readState } from "@nyte-ai/canvas/protocol";
import type { CanvasModule } from "@nyte-ai/canvas/protocol";
import type { CanvasDraftView, CanvasView } from "@nyte-ai/sdk/server";
import { Glyph } from "../ui/glyph.tsx";
import { Inset } from "../ui/layout.tsx";
import { opacities, radii, sizes, space, tokens } from "../ui/theme.ts";
import { drawnModule, useDrawnCanvas, useSaveCanvasState } from "./canvas-reads.ts";
import type { ChatCanvases } from "./canvas-reads.ts";
import { CanvasWebView } from "./canvas-web-view.tsx";
import type { CanvasFit } from "./canvas-web-view.tsx";
import { Text } from "@nyte-ai/ui/text";

/**
 * A canvas the agent drew, at the call that drew it. The latest version is live; one the agent has
 * since updated is a line that points to the newer one, with no web view. While the call runs, its
 * draft streams into one web view, which then loads the version the call kept.
 */
export function CanvasCard({
  view,
  draft,
  canvases,
}: {
  view: CanvasView | undefined;
  draft?: CanvasDraftView | undefined;
  canvases: ChatCanvases;
}) {
  if (view !== undefined && view.version < view.latest) {
    return (
      <Inset start="composer" end="composer">
        <Text size="base" tone="secondary" tabular style={styles.title}>
          {view.title}: updated to version {view.latest} below
        </Text>
      </Inset>
    );
  }

  return <CallCanvasCard view={view} draft={draft} canvases={canvases} />;
}

function CallCanvasCard({
  view,
  draft,
  canvases,
}: {
  view: CanvasView | undefined;
  draft: CanvasDraftView | undefined;
  canvases: ChatCanvases;
}) {
  const [drafted] = useState(draft !== undefined);

  return <LiveCanvasCard view={view} draft={drafted ? draft : undefined} canvases={canvases} />;
}

function LiveCanvasCard({
  view,
  draft,
  canvases,
}: {
  view: CanvasView | undefined;
  draft: CanvasDraftView | undefined;
  canvases: ChatCanvases;
}) {
  const [shownDraft, setShownDraft] = useState(draft);
  if (draft !== undefined && draft !== shownDraft) setShownDraft(draft);
  const read = useDrawnCanvas(canvases, view);
  const save = useSaveCanvasState(canvases, read.kind === "drawn" ? read.drawn : undefined);
  const focused = useIsFocused();
  const [expanded, setExpanded] = useState(false);
  const windowWidth = useWindowDimensions().width;
  const [width, setWidth] = useState<number>();
  const [fit, setFit] = useState<CanvasFit>();
  const [tallestDraft, setTallestDraft] = useState(0);
  const drawn = read.kind === "drawn" ? read.drawn : undefined;
  const drafting = drawn === undefined && shownDraft !== undefined;
  const startHeight = canvasStartHeight(
    { height: (drafting ? shownDraft.height : view?.height) ?? null },
    width ?? windowWidth,
  );
  const height = drafting
    ? Math.max(fit?.height ?? startHeight, tallestDraft)
    : (fit?.height ?? startHeight);
  const module = drafting ? draftModule(shownDraft) : drawn && drawnModule(drawn);
  const title = drafting ? (shownDraft.title ?? "") : (view?.title ?? "");

  useFocusEffect(() => setExpanded(false));

  if (view === undefined && shownDraft === undefined) return null;

  const openFullScreen = () => {
    if (view === undefined) return;
    Keyboard.dismiss();
    setExpanded(true);
    router.push({
      pathname: "/canvas/[id]",
      params: { id: canvases.chat, canvas: view.canvas, version: String(view.version) },
    });
  };

  return (
    <Inset start="composer" end="composer">
      <html.div style={styles.card}>
        <html.div style={styles.header}>
          <Glyph name="rectangle.3.group.fill" size="chip" />
          <Text size="base" tone="secondary" tabular style={styles.title}>
            {title}
          </Text>
          {drafting ? (
            <Text size="base" tone="tertiary" tabular style={styles.drafting}>
              Drafting
            </Text>
          ) : view === undefined || view.runtime > CANVAS_RUNTIME ? null : (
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
          ) : (expanded && !focused) || module === undefined ? (
            <View style={{ height }} />
          ) : (
            <CanvasWebView
              canvas={module}
              onSave={drafting ? undefined : save}
              size={{ height, scrolls: fit?.scrolls ?? false }}
              onResize={(next) => {
                setFit(next);
                if (drafting) setTallestDraft((tallest) => Math.max(tallest, next.height));
              }}
            />
          )}
        </View>
      </html.div>
    </Inset>
  );
}

function draftModule(draft: CanvasDraftView): CanvasModule {
  const state = readState(draft.state);

  return {
    runtime: draft.runtime,
    code: draft.code,
    title: draft.title ?? "",
    draft: true,
    ...(state === undefined ? {} : { state }),
  };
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
  drafting: { flexShrink: 0, paddingInlineEnd: space.slot },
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
