import { useState } from "react";
import type { ReactNode } from "react";
import { StatusBar, View } from "react-native";
import { router } from "expo-router";
import { Stack } from "expo-router/stack";
import { useHeaderHeight } from "expo-router/react-navigation";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { css, html } from "react-strict-dom";
import { canvasStartHeight } from "@nyte-ai/canvas/protocol";
import type { CanvasModule } from "@nyte-ai/canvas/protocol";
import type { Connection } from "@nyte-ai/sdk/connect";
import { useCanvasesFeed, useConnectionState } from "@nyte-ai/sdk/react";
import type { CanvasDrawn } from "@nyte-ai/sdk/server";
import { DarkScheme } from "../ui/dark-scheme.tsx";
import { Inset } from "../ui/layout.tsx";
import { Loader } from "../ui/loader.tsx";
import { iconSizes, radii, space, tokens, useTheme } from "../ui/theme.ts";
import { Unavailable } from "../ui/unavailable.tsx";
import { chatCanvases, useDrawnCanvas } from "./canvas-reads.ts";
import type { DrawnRead } from "./canvas-reads.ts";
import { CanvasWebView } from "./canvas-web-view.tsx";
import type { CanvasFit } from "./canvas-web-view.tsx";

type CanvasLoad =
  | { kind: "content"; drawn: CanvasDrawn }
  | { kind: "loading" }
  | { kind: "unavailable"; title: string; description: string };

/** Opens the chat on the owner's Mac, where the app can. */
export interface OpenOnMac {
  readonly name: string;
  readonly open: () => void;
}

/**
 * A canvas on its own, dark, under a native header with close and, when given, Open on Mac. It
 * follows the chat's `canvas.watch`, so a canvas the agent draws again shows its new revision.
 */
export function CanvasScreen({
  connection,
  chat,
  canvas,
  mac,
}: {
  connection: Connection;
  chat: string;
  canvas: string;
  mac?: OpenOnMac;
}) {
  const canvases = chatCanvases(connection, chat);
  const feed = useCanvasesFeed(connection, chat);
  const state = useConnectionState(connection);
  const view =
    feed.status === "ready"
      ? feed.data.canvases.find((candidate) => candidate.canvas === canvas)
      : undefined;
  const read = useDrawnCanvas(canvases, view);
  const away =
    state.kind === "away" ? state.reason : state.kind === "refused" ? state.message : undefined;
  const load = canvasLoad(feed.status === "ready", view !== undefined, read, away);

  return (
    <DarkScheme>
      <CanvasFrame title={load.kind === "content" ? load.drawn.title : "Canvas"} mac={mac}>
        {load.kind === "content" ? (
          <FullCanvas module={load.drawn} />
        ) : (
          <CanvasPlaceholder load={load} />
        )}
      </CanvasFrame>
    </DarkScheme>
  );
}

function canvasLoad(
  listed: boolean,
  found: boolean,
  read: DrawnRead,
  away: string | undefined,
): CanvasLoad {
  if (read.kind === "drawn") return { kind: "content", drawn: read.drawn };

  if (away !== undefined) {
    return { kind: "unavailable", title: "Couldn't load the canvas", description: away };
  }

  if (listed && !found) {
    return {
      kind: "unavailable",
      title: "Canvas not found",
      description: "It's no longer in this chat.",
    };
  }

  if (read.kind === "failed") {
    return {
      kind: "unavailable",
      title: "Canvas unavailable",
      description: "This canvas can't be shown.",
    };
  }

  return { kind: "loading" };
}

function CanvasPlaceholder({ load }: { load: Exclude<CanvasLoad, { kind: "content" }> }) {
  const theme = useTheme();

  if (load.kind === "loading") return <Loader size={iconSizes.row} color={theme.secondaryLabel} />;

  return <Unavailable title={load.title} description={load.description} />;
}

function CanvasFrame({
  title,
  mac,
  children,
}: {
  title: string;
  mac: OpenOnMac | undefined;
  children: ReactNode;
}) {
  const theme = useTheme();
  const top = useHeaderHeight();
  const bottom = useSafeAreaInsets().bottom;

  return (
    <html.div style={[styles.screen, styles.safeArea(top, bottom)]}>
      <StatusBar barStyle="light-content" />
      <Stack.Screen
        options={{
          title,
          headerTintColor: theme.label,
          headerTitleStyle: { color: theme.label },
        }}
      />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button
          icon="xmark"
          accessibilityLabel="Close canvas"
          onPress={() => router.back()}
        />
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button
          icon="laptopcomputer"
          accessibilityLabel={`Open on ${mac?.name ?? "Mac"}`}
          hidden={mac === undefined}
          onPress={() => mac?.open()}
        />
      </Stack.Toolbar>
      <html.div style={styles.content}>{children}</html.div>
    </html.div>
  );
}

function FullCanvas({ module }: { module: CanvasModule & Pick<CanvasDrawn, "height"> }) {
  const theme = useTheme();
  const [room, setRoom] = useState<number>();
  const [width, setWidth] = useState<number>();
  const [fit, setFit] = useState<CanvasFit>();
  const natural = fit?.height ?? canvasStartHeight({ height: module.height ?? null }, width);
  const height = room === undefined ? natural : Math.min(natural, room);

  return (
    <View
      style={{ flex: 1, justifyContent: "center" }}
      onLayout={(event) => setRoom(event.nativeEvent.layout.height)}
    >
      <Inset>
        <View
          onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
          style={{
            height,
            borderRadius: radii.code,
            borderCurve: "continuous",
            overflow: "hidden",
            backgroundColor: theme.elevated,
          }}
        >
          <CanvasWebView
            canvas={module}
            size={{ height, scrolls: (fit?.scrolls ?? false) || natural > height }}
            onResize={setFit}
          />
        </View>
      </Inset>
    </View>
  );
}

const styles = css.create({
  screen: {
    display: "flex",
    flexDirection: "column",
    width: "100%",
    height: "100%",
    backgroundColor: tokens.paper,
  },
  safeArea: (top: number, bottom: number) => ({ paddingTop: top, paddingBottom: bottom }),
  content: {
    display: "flex",
    flexDirection: "column",
    flexGrow: 1,
    flexShrink: 1,
    minHeight: 0,
    justifyContent: "center",
    alignItems: "stretch",
    paddingBlock: space.gutter,
  },
});
