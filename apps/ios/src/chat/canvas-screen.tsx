import { useState } from "react";
import type { ReactNode } from "react";
import { StatusBar, View } from "react-native";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { css, html } from "react-strict-dom";
import { canvas } from "@nyte-ai/plugin/canvas/schema";
import type { CanvasState } from "@nyte-ai/plugin/canvas/schema";
import { canvasStartHeight } from "@nyte-ai/plugin/canvas/protocol";
import type { PartId, SessionId } from "@nyte-ai/sdk";
import { useHost, useHostStatus } from "../computers/host-context.tsx";
import { useChat } from "../computers/live.ts";
import { DarkScheme } from "../ui/dark-scheme.tsx";
import { GlassButton } from "../ui/glass-button.tsx";
import { Bar, Inset } from "../ui/layout.tsx";
import { LegacyFloatingTitle } from "../ui/legacy-floating-title.tsx";
import { Loader } from "../ui/loader.tsx";
import { tokens, useTheme, themes, space, iconSizes, radii } from "../ui/theme.ts";
import { CanvasWebView } from "./canvas-frame.tsx";
import { OpenOnMacButton } from "../remote/open-on-mac.tsx";
import type { CanvasFit } from "./canvas-frame.tsx";
import { Unavailable } from "../ui/unavailable.tsx";

export function CanvasNotFound() {
  return (
    <Frame title="Canvas">
      <Unavailable title="Canvas not found" description="This canvas doesn't exist." />
    </Frame>
  );
}

export function CanvasScreen({ sessionId, part }: { sessionId: SessionId; part: PartId }) {
  const theme = useTheme();
  const { client } = useHost();
  const handle = client.session(sessionId).part(part);
  const chat = useChat(client, sessionId, undefined);
  const copy = useHostStatus().copy;

  if (chat === undefined && copy.shown) {
    return (
      <Frame title="Canvas">
        <Unavailable title="Couldn't load the canvas" description={copy.title} />
      </Frame>
    );
  }

  if (chat === undefined) {
    return (
      <Frame title="Canvas">
        <html.div style={styles.centered}>
          <Loader size={iconSizes.row} color={theme.secondaryLabel} />
        </html.div>
      </Frame>
    );
  }

  const view = chat.view.parts.find((candidate) => candidate.id === part);

  if (view === undefined) {
    return (
      <Frame title="Canvas">
        <Unavailable title="Canvas not found" description="It's no longer in this chat." />
      </Frame>
    );
  }

  const checked = canvas.state["~standard"].validate(view.state);

  if (checked instanceof Promise || checked.issues !== undefined) {
    return (
      <Frame title="Canvas">
        <Unavailable title="Canvas unavailable" description="This canvas can't be shown." />
      </Frame>
    );
  }
  const state = checked.value;

  return (
    <Frame
      title={state.title}
      lightbox
      trailing={<OpenOnMacButton action="chat.open" input={() => ({ session: sessionId })} />}
    >
      <FullCanvas
        state={state}
        onReport={(message) => void handle.act("report", { message }).catch(() => undefined)}
      />
    </Frame>
  );
}

function Frame({
  title,
  lightbox = false,
  trailing,
  children,
}: {
  title: string;
  lightbox?: boolean;
  trailing?: ReactNode;
  children: ReactNode;
}) {
  const insets = useSafeAreaInsets();

  const bar = (
    <Bar>
      <GlassButton
        label="Close canvas"
        systemImage="xmark"
        iconOnly
        onPress={() => router.back()}
      />
      <LegacyFloatingTitle title={title} />
      {trailing}
    </Bar>
  );

  return (
    <html.div
      style={[
        styles.screen,
        lightbox && styles.lightbox,
        styles.safeArea(insets.top, insets.bottom),
      ]}
    >
      {lightbox ? <StatusBar barStyle="light-content" /> : null}
      {lightbox ? <DarkScheme>{bar}</DarkScheme> : bar}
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
  lightbox: { backgroundColor: themes.dark.paper },
  safeArea: (top: number, bottom: number) => ({ paddingTop: top, paddingBottom: bottom }),
  content: {
    display: "flex",
    flexDirection: "column",
    flexGrow: 1,
    flexShrink: 1,
    minHeight: 0,
    paddingBlock: space.gutter,
  },
  centered: {
    display: "flex",
    flexGrow: 1,
    alignItems: "center",
    justifyContent: "center",
  },
});
