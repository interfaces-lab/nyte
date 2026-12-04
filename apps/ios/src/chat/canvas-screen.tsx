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
import { useHost } from "../computers/host-context.tsx";
import { linkMessage, useChat, useLink } from "../computers/live.ts";
import { TitleChip } from "../ui/chip.tsx";
import { EmptyState } from "../ui/empty-state.tsx";
import { GlassButton } from "../ui/glass-button.tsx";
import { Bar, Gutter } from "../ui/layout.tsx";
import { Loader } from "../ui/loader.tsx";
import { glyphs, radii, space, themes, tokens, useTheme } from "../ui/theme.ts";
import { CanvasWebView } from "./canvas-frame.tsx";
import { OpenOnMacButton } from "../remote/open-on-mac.tsx";
import type { CanvasFit } from "./canvas-frame.tsx";

export function CanvasNotFound() {
  return (
    <Frame title="Canvas">
      <EmptyState title="Canvas not found" description="This canvas doesn't exist." />
    </Frame>
  );
}

export function CanvasScreen({ sessionId, part }: { sessionId: SessionId; part: PartId }) {
  const theme = useTheme();
  const { client } = useHost();
  const handle = client.session(sessionId).part(part);
  const chat = useChat(client, sessionId, undefined);
  const unavailable = linkMessage(useLink(client));

  if (chat === undefined && unavailable !== undefined) {
    return (
      <Frame title="Canvas">
        <EmptyState title="Couldn't load the canvas" description={unavailable} />
      </Frame>
    );
  }

  if (chat === undefined) {
    return (
      <Frame title="Canvas">
        <html.div style={styles.centered}>
          <Loader size={glyphs.row} color={theme.secondaryLabel} />
        </html.div>
      </Frame>
    );
  }

  const view = chat.view.parts.find((candidate) => candidate.id === part);

  if (view === undefined) {
    return (
      <Frame title="Canvas">
        <EmptyState title="Canvas not found" description="It's no longer in this chat." />
      </Frame>
    );
  }

  const checked = canvas.state["~standard"].validate(view.state);

  if (checked instanceof Promise || checked.issues !== undefined) {
    return (
      <Frame title="Canvas">
        <EmptyState title="Canvas unavailable" description="This canvas can't be shown." />
      </Frame>
    );
  }
  const state = checked.value;

  return (
    <Frame
      title={state.title}
      lightbox
      trailing={
        <OpenOnMacButton action="chat.open" input={() => ({ session: sessionId })} scheme="dark" />
      }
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
  const scheme = lightbox ? "dark" : undefined;

  return (
    <html.div
      style={[
        styles.screen,
        lightbox && styles.lightbox,
        styles.safeArea(insets.top, insets.bottom),
      ]}
    >
      {lightbox ? <StatusBar barStyle="light-content" /> : null}
      <Bar>
        <GlassButton
          label="Close canvas"
          systemImage="xmark"
          iconOnly
          scheme={scheme}
          onPress={() => router.back()}
        />
        <TitleChip title={title} glass scheme={scheme} />
        {trailing}
      </Bar>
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
      <Gutter>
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
      </Gutter>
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
