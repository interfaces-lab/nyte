import { useState } from "react";
import type { ReactNode } from "react";
import { StatusBar, View } from "react-native";
import { router } from "expo-router";
import { Stack } from "expo-router/stack";
import { useHeaderHeight } from "expo-router/react-navigation";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { css, html } from "react-strict-dom";
import { canvas } from "@nyte-ai/plugin/canvas/schema";
import type { CanvasState } from "@nyte-ai/plugin/canvas/schema";
import { canvasStartHeight } from "@nyte-ai/plugin/canvas/protocol";
import type { HeadName, PartId, SessionId } from "@nyte-ai/sdk";
import type { HeadView } from "@nyte-ai/sdk/client";
import { useHost, useHostStatus } from "../computers/host-context.tsx";
import { hostUnavailableReason } from "../computers/host-status.ts";
import { useOpenOnMac } from "../remote/open-on-mac.tsx";
import { DarkScheme } from "../ui/dark-scheme.tsx";
import { Inset } from "../ui/layout.tsx";
import { Loader } from "../ui/loader.tsx";
import { iconSizes, radii, space, tokens, useTheme } from "../ui/theme.ts";
import { Unavailable } from "../ui/unavailable.tsx";
import { CanvasWebView } from "./canvas-web-view.tsx";
import type { CanvasFit } from "./canvas-web-view.tsx";
import { useChatView } from "./use-chat-view.ts";

type CanvasLoad =
  | { kind: "content"; state: CanvasState }
  | { kind: "loading" }
  | { kind: "unavailable"; title: string; description: string };

/** A canvas on its own, dark, under a native header with close and Open on Mac. */
export function CanvasScreen({
  session,
  part,
  head,
}: {
  session: SessionId;
  part: PartId;
  head: HeadName | undefined;
}) {
  const host = useHost();
  const chat = useChatView(session, head);
  const away = hostUnavailableReason(useHostStatus(chat.fresh).status, host.host.name);
  const load = canvasLoad(chat.view, part, away);
  const handle = host.client.session(session).part(part);

  return (
    <DarkScheme>
      <CanvasFrame title={load.kind === "content" ? load.state.title : "Canvas"} session={session}>
        {load.kind === "content" ? (
          <FullCanvas
            state={load.state}
            onReport={(message) => void handle.act("report", { message }).catch(() => undefined)}
          />
        ) : (
          <CanvasPlaceholder load={load} />
        )}
      </CanvasFrame>
    </DarkScheme>
  );
}

function canvasLoad(
  view: HeadView | undefined,
  part: PartId,
  away: string | undefined,
): CanvasLoad {
  if (view === undefined && away !== undefined) {
    return { kind: "unavailable", title: "Couldn't load the canvas", description: away };
  }

  if (view === undefined) return { kind: "loading" };
  const found = view.parts.find((candidate) => candidate.id === part);

  if (found === undefined) {
    return {
      kind: "unavailable",
      title: "Canvas not found",
      description: "It's no longer in this chat.",
    };
  }

  const checked = canvas.state["~standard"].validate(found.state);

  if (checked instanceof Promise || checked.issues !== undefined) {
    return {
      kind: "unavailable",
      title: "Canvas unavailable",
      description: "This canvas can't be shown.",
    };
  }

  return { kind: "content", state: checked.value };
}

function CanvasPlaceholder({ load }: { load: Exclude<CanvasLoad, { kind: "content" }> }) {
  const theme = useTheme();

  if (load.kind === "loading") return <Loader size={iconSizes.row} color={theme.secondaryLabel} />;

  return <Unavailable title={load.title} description={load.description} />;
}

function CanvasFrame({
  title,
  session,
  children,
}: {
  title: string;
  session: SessionId;
  children: ReactNode;
}) {
  const theme = useTheme();
  const top = useHeaderHeight();
  const bottom = useSafeAreaInsets().bottom;
  const mac = useOpenOnMac("chat.open");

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
          onPress={() => mac?.open(() => ({ session }))}
        />
      </Stack.Toolbar>
      <html.div style={styles.content}>{children}</html.div>
    </html.div>
  );
}

function FullCanvas({
  state,
  onReport,
}: {
  state: CanvasState;
  onReport: (message: string) => void;
}) {
  const theme = useTheme();
  const [room, setRoom] = useState<number>();
  const [width, setWidth] = useState<number>();
  const [fit, setFit] = useState<CanvasFit>();
  const natural = fit?.height ?? canvasStartHeight(state, width);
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
            canvas={state}
            size={{ height, scrolls: (fit?.scrolls ?? false) || natural > height }}
            onResize={setFit}
            onReport={onReport}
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
