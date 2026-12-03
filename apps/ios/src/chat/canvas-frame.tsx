import { useEffect, useRef, useState } from "react";
import { AppState, StyleSheet, View, useColorScheme, useWindowDimensions } from "react-native";
import { WebView } from "react-native-webview";
import type { WebViewMessageEvent } from "react-native-webview";
import Constants from "expo-constants";
import { useFocusEffect, useIsFocused } from "expo-router";
import { css, html } from "react-strict-dom";
import { shell } from "@nyte-ai/canvas/shell-inline";
import {
  CANVAS_DEFAULT_HEIGHT,
  CANVAS_RUNTIME,
  canvasStartHeight,
  hostContextChangedNotification,
  initializeResult,
  libraryResult,
  openLinkResult,
  renderNotification,
} from "@nyte-ai/plugin/canvas/protocol";
import type { CanvasState } from "@nyte-ai/plugin/canvas/schema";
import { Glyph } from "../ui/glyph.tsx";
import { Gutter } from "../ui/layout.tsx";
import { Loader } from "../ui/loader.tsx";
import {
  cardParts,
  glyphs,
  layout,
  radii,
  space,
  states,
  textStyles,
  textTones,
  tokens,
  useTheme,
} from "../ui/theme.ts";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import { mobileHostContext, shellEffect, shellScript, startupScript } from "./canvas-host.ts";
import type { ShellBound } from "./canvas-host.ts";
import { openExternalLink } from "./markdown.tsx";
import type { ChatRow } from "./transcript-rows.ts";

const HOST_INFO = {
  name: "nyte-ios",
  version: Constants.expoConfig?.version ?? "0.0.0",
} as const;

const EVERY_ORIGIN = ["*"];

const STOPPED = "This canvas stopped responding.";

function inject(view: WebView<unknown> | null, message: ShellBound): void {
  view?.injectJavaScript(shellScript(message));
}

export interface CanvasFit {
  readonly height: number;
  readonly scrolls: boolean;
}

export function CanvasFrame({
  item,
  onReport,
  onExpand,
}: {
  item: Extract<ChatRow, { kind: "canvas" }>;
  onReport: (message: string) => void;
  onExpand: () => void;
}) {
  const focused = useIsFocused();
  const [expanded, setExpanded] = useState(false);

  const windowWidth = useWindowDimensions().width;
  const [width, setWidth] = useState<number>();
  const [fit, setFit] = useState<CanvasFit>();
  const height = fit?.height ?? canvasStartHeight(item, width ?? windowWidth);

  useFocusEffect(() => setExpanded(false));

  return (
    <Gutter end="answer">
      <html.div style={styles.card}>
        <html.div style={styles.header}>
          <Glyph name="rectangle.3.group.fill" size="chip" />
          <html.span style={[textStyles.meta, styles.title]}>{item.title}</html.span>
          {item.runtime > CANVAS_RUNTIME ? null : (
            <html.button
              aria-label="Open Full Screen"
              onClick={() => {
                setExpanded(true);
                onExpand();
              }}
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
              canvas={item}
              size={{ height, scrolls: fit?.scrolls ?? false }}
              onResize={setFit}
              onReport={onReport}
            />
          )}
        </View>
      </html.div>
    </Gutter>
  );
}

export function CanvasWebView({
  canvas,
  size,
  onResize,
  onReport,
}: {
  canvas: Pick<CanvasState, "runtime" | "title" | "code" | "error">;
  size: CanvasFit;
  onResize: (fit: CanvasFit) => void;
  onReport: (message: string) => void;
}) {
  const theme = useTheme();
  const scheme = useColorScheme() === "dark" ? "dark" : "light";
  const webView = useRef<WebView<unknown>>(null);
  const crashed = useRef(false);
  const reported = useRef<string>(undefined);
  const [generation, setGeneration] = useState(0);
  const [ready, setReady] = useState(false);

  useMountEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") crashed.current = false;
    });

    return () => subscription.remove();
  });

  const [failure, setFailure] = useState<{ code: string; message: string; fatal: boolean }>();
  const shown = failure?.code === canvas.code ? failure : undefined;

  // oxlint-disable-next-line nyte-code/no-direct-effect -- injects the module into the WebView shell on load and change
  useEffect(() => {
    if (!ready) return;
    inject(
      webView.current,
      renderNotification({ runtime: canvas.runtime, code: canvas.code, title: canvas.title }),
    );
  }, [ready, canvas.runtime, canvas.code, canvas.title]);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- injects the color scheme into the WebView shell
  useEffect(() => {
    if (ready) inject(webView.current, hostContextChangedNotification({ theme: scheme }));
  }, [ready, scheme]);

  const fail = (message: string) => {
    setFailure({ code: canvas.code, message, fatal: false });

    if (reported.current === message || canvas.error === message) return;
    reported.current = message;
    onReport(message);
  };

  const onMessage = (event: WebViewMessageEvent) => {
    const effect = shellEffect(event.nativeEvent.data);

    if (effect === undefined) return;

    switch (effect.kind) {
      case "initialize":
        inject(webView.current, initializeResult(effect.id, HOST_INFO, mobileHostContext(scheme)));
        break;
      case "ready":
        setReady(true);
        break;
      case "height":
        onResize({ height: effect.height, scrolls: effect.scrolls });
        break;
      case "open-link":
        void openExternalLink(effect.url).then((opened) =>
          inject(webView.current, openLinkResult(effect.id, !opened)),
        );
        break;
      case "library":
        inject(webView.current, libraryResult(effect.name, shell.libraries[effect.name]));
        break;
      case "error":
        fail(effect.message);
        break;
      default: {
        const exhaustive: never = effect;

        return exhaustive;
      }
    }
  };

  const restart = () => {
    if (crashed.current) {
      setReady(false);
      setFailure({ code: canvas.code, message: STOPPED, fatal: true });

      return;
    }

    crashed.current = true;
    setReady(false);
    setGeneration((current) => current + 1);
  };

  if (canvas.runtime > CANVAS_RUNTIME) return <Notice>Update Nyte to see this canvas.</Notice>;

  if (shown?.fatal === true) return <Notice>{shown.message}</Notice>;

  return (
    <>
      <View style={{ height: size.height }}>
        <WebView<unknown>
          key={generation}
          ref={webView}
          source={{ html: shell.html }}
          injectedJavaScriptBeforeContentLoaded={startupScript(scheme)}
          originWhitelist={EVERY_ORIGIN}
          onShouldStartLoadWithRequest={(request) => request.url === "about:blank"}
          onMessage={onMessage}
          onOpenWindow={(event) => void openExternalLink(event.nativeEvent.targetUrl)}
          onContentProcessDidTerminate={restart}
          scrollEnabled={size.scrolls}
          bounces={false}
          showsVerticalScrollIndicator={size.scrolls}
          showsHorizontalScrollIndicator={false}
          automaticallyAdjustContentInsets={false}
          allowsLinkPreview={false}
          dataDetectorTypes="none"
          accessibilityLabel={canvas.title}
          style={{ flex: 1, backgroundColor: "transparent" }}
        />
        {ready ? null : (
          <View style={StyleSheet.absoluteFill} pointerEvents="none">
            <html.div style={styles.loading}>
              <Loader size={glyphs.row} color={theme.secondaryLabel} />
            </html.div>
          </View>
        )}
      </View>
      {shown === undefined ? null : (
        <html.div role="status" style={styles.failure}>
          <Glyph name="exclamationmark.circle.fill" size="status" tone="failed" />
          <html.span style={[textStyles.meta, textTones.error, styles.failureText]}>
            {shown.message}
          </html.span>
        </html.div>
      )}
    </>
  );
}

function Notice({ children }: { children: string }) {
  return (
    <html.div role="status" style={styles.notice}>
      <html.span style={[textStyles.content, textTones.secondary, styles.centered]}>
        {children}
      </html.span>
    </html.div>
  );
}

const styles = css.create({
  card: {
    display: "flex",
    flexDirection: "column",
    borderRadius: radii.code,
    borderCurve: "continuous",
    borderWidth: layout.hairline,
    borderStyle: "solid",
    borderColor: tokens.divider,
    backgroundColor: tokens.paper,
    overflow: "hidden",
  },
  header: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: layout.controlGap,
    minHeight: layout.target,
    paddingInlineStart: space.slot,
  },
  title: { flexGrow: 1, flexShrink: 1, minWidth: 0, lineClamp: 1, textAlign: "start" },
  expand: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    width: layout.target,
    height: layout.target,
    borderWidth: 0,
    padding: 0,
    backgroundColor: "transparent",
    opacity: { default: 1, ":active": states.pressedOpacity },
  },
  loading: {
    display: "flex",
    flexGrow: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  notice: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    minHeight: CANVAS_DEFAULT_HEIGHT,
    padding: space.slot,
  },
  centered: { textAlign: "center" },
  failure: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: layout.controlGap,
    paddingBlock: cardParts.insetBlock,
    paddingInline: space.slot,
  },
  failureText: { flexShrink: 1 },
});
