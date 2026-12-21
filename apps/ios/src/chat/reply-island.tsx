import { useRef, useState } from "react";
import { View, useWindowDimensions } from "react-native";
import { css, html } from "react-strict-dom";
import { canvasStartHeight } from "@nyte-ai/canvas/protocol";
import type { CanvasModule } from "@nyte-ai/canvas/protocol";
import type { CanvasIslandView } from "@nyte-ai/sdk/server";
import type { IslandSegment } from "@nyte-ai/sdk/view";
import { Text } from "@nyte-ai/ui/text";
import { space } from "../ui/theme.ts";
import { useActiveChat, useChatPresentation } from "./active-chat.tsx";
import { drawnModule, useDrawnCanvas, useSaveCanvasState } from "./canvas-reads.ts";
import { CanvasWebView } from "./canvas-web-view.tsx";
import type { CanvasFit } from "./canvas-web-view.tsx";
import { Markdown } from "./markdown.tsx";

/**
 * A `ui` island in a reply, drawn in place with no chrome, at the reply's width. While its text
 * streams it shows the drafts canvas.watch lists for it, and once its message is saved the same web
 * view loads the canvas the island was kept as, so what the owner set carries over. The transcript's
 * list mounts it only near the screen. An island that fails to compile or render shows its source
 * with a line saying why, and a render failure is reported to the server.
 */
export function ReplyIsland({ island }: { island: IslandSegment }) {
  const { canvases } = useChatPresentation();
  const { islands, canvasViews } = useActiveChat();
  const draft = island.draft === undefined ? undefined : islands.get(island.draft);
  const view = island.call === undefined ? undefined : canvasViews.get(island.call);
  const [shownDraft, setShownDraft] = useState<CanvasIslandView>();
  if (draft?.code !== undefined && draft !== shownDraft) setShownDraft(draft);
  const read = useDrawnCanvas(canvases, view?.error === undefined ? view : undefined);
  const drawn = read.kind === "drawn" ? read.drawn : undefined;
  const save = useSaveCanvasState(canvases, drawn);
  const windowWidth = useWindowDimensions().width;
  const [width, setWidth] = useState<number>();
  const [fit, setFit] = useState<CanvasFit>();
  const [tallestDraft, setTallestDraft] = useState(0);
  const [failed, setFailed] = useState<{ key: string; message: string }>();
  const reportedHeight = useRef(false);
  const key = view === undefined ? undefined : `${view.canvas}@${String(view.version)}`;
  const drafting = drawn === undefined;
  const module: CanvasModule | undefined = drafting
    ? draftModule(shownDraft)
    : { ...drawnModule(drawn), title: "" };
  const startHeight = canvasStartHeight({ height: view?.height ?? null }, width ?? windowWidth);
  const height = drafting
    ? Math.max(fit?.height ?? startHeight, tallestDraft)
    : (fit?.height ?? startHeight);

  const failure =
    view?.error ??
    (draft?.complete === true ? draft.errors?.join("\n") : undefined) ??
    (read.kind === "failed" ? "its canvas couldn’t be loaded" : undefined) ??
    (failed !== undefined && failed.key === key ? failed.message : undefined);

  if (failure !== undefined) return <IslandSource island={island} failure={failure} />;

  if (module === undefined) {
    return island.call !== undefined && view === undefined && shownDraft === undefined ? (
      <IslandSource island={island} failure={undefined} />
    ) : null;
  }

  return (
    <View onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      <CanvasWebView
        canvas={module}
        onSave={drafting ? undefined : save}
        size={{ height, scrolls: fit?.scrolls ?? false }}
        onResize={(next) => {
          setFit(next);
          if (drafting) setTallestDraft((tallest) => Math.max(tallest, next.height));
          if (drawn === undefined || reportedHeight.current || view?.height !== undefined) return;
          reportedHeight.current = true;
          void canvases.report(drawn.canvas, drawn.version, { height: next.height }).catch(() => {
            reportedHeight.current = false;
          });
        }}
        onError={(message) => {
          if (drawn === undefined || key === undefined) return;
          setFailed({ key, message });
          void canvases.report(drawn.canvas, drawn.version, { error: message }).catch(() => {});
        }}
      />
    </View>
  );
}

function IslandSource({ island, failure }: { island: IslandSegment; failure: string | undefined }) {
  const fence = "`".repeat(Math.max(3, longestRun(island.source) + 1));

  return (
    <html.div style={styles.fallback}>
      {failure === undefined ? null : (
        <Text size="base" tone="secondary" tabular style={styles.note}>
          {`This view couldn’t be drawn: ${failure.split("\n")[0] ?? ""}`}
        </Text>
      )}
      <Markdown
        text={`${fence}tsx\n${island.source.endsWith("\n") ? island.source : `${island.source}\n`}${fence}`}
      />
    </html.div>
  );
}

function longestRun(source: string): number {
  let longest = 0;
  for (const match of source.matchAll(/`+/gu)) longest = Math.max(longest, match[0].length);
  return longest;
}

function draftModule(draft: CanvasIslandView | undefined): CanvasModule | undefined {
  if (draft?.code === undefined) return undefined;

  return { runtime: draft.runtime ?? 1, code: draft.code, title: "", draft: true };
}

const styles = css.create({
  fallback: { display: "flex", flexDirection: "column", gap: space.tight },
  note: { lineClamp: 1, textAlign: "start" },
});
