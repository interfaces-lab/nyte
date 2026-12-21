import { useEffect, useEffectEvent, useRef, useState } from "react";
import { AppState, StyleSheet, View, useColorScheme } from "react-native";
import { WebView } from "react-native-webview";
import type { WebViewMessageEvent } from "react-native-webview";
import Constants from "expo-constants";
import { css, html } from "react-strict-dom";
import { shell } from "@nyte-ai/canvas/shell-inline";
import {
  CANVAS_DEFAULT_HEIGHT,
  CANVAS_RUNTIME,
  hostContextChangedNotification,
  initializeResult,
  libraryResult,
  openLinkResult,
  renderNotification,
} from "@nyte-ai/canvas/protocol";
import type { CanvasModule, CanvasState } from "@nyte-ai/canvas/protocol";
import { Glyph } from "../ui/glyph.tsx";
import { Loader } from "../ui/loader.tsx";
import {
  useForcedScheme,
  useTheme,
  space,
  iconSizes,
  cards,
  textStyles,
  textTones,
} from "../ui/theme.ts";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import { mobileHostContext, shellEffect, shellScript, startupScript } from "./canvas-host.ts";
import type { ShellBound } from "./canvas-host.ts";
import { useOpenWebLink } from "./reply-links.tsx";
import { Text } from "@nyte-ai/ui/text";

const HOST_INFO = {
  name: "nyte-ios",
  version: Constants.expoConfig?.version ?? "0.0.0",
} as const;

const EVERY_ORIGIN = ["*"];

const STOPPED = "This canvas stopped responding.";

const SAVE_DELAY = 300;

function inject(view: WebView<unknown> | null, message: ShellBound): void {
  view?.injectJavaScript(shellScript(message));
}

export interface CanvasFit {
  readonly height: number;
  readonly scrolls: boolean;
}

/**
 * A canvas in a web view of the shell. It starts from the state its version was saved with, and
 * hands what the owner sets to `onSave` once it has settled for 300 ms.
 */
export function CanvasWebView({
  canvas,
  size,
  onResize,
  onSave,
  onError,
}: {
  canvas: CanvasModule;
  size: CanvasFit;
  onResize: (fit: CanvasFit) => void;
  onSave?: (state: CanvasState) => void;
  /** Hears what failed to load or render, which the view shows below the canvas too. */
  onError?: (message: string) => void;
}) {
  const theme = useTheme();
  const openWebLink = useOpenWebLink();
  const system = useColorScheme() === "dark" ? "dark" : "light";
  const scheme = useForcedScheme() ?? system;
  const webView = useRef<WebView<unknown>>(null);
  const crashed = useRef(false);
  const [generation, setGeneration] = useState(0);
  const [ready, setReady] = useState(false);
  const latest = useRef<CanvasState>(undefined);
  const pending = useRef<{ timer: ReturnType<typeof setTimeout>; flush: () => void }>(undefined);
  const hold = (state: CanvasState) => {
    latest.current = state;
    clearTimeout(pending.current?.timer);
    const flush = () => {
      clearTimeout(pending.current?.timer);
      pending.current = undefined;
      onSave?.(state);
    };
    pending.current = { timer: setTimeout(flush, SAVE_DELAY), flush };
  };
  const module = useEffectEvent((): CanvasModule => {
    const state = latest.current ?? canvas.state;

    return {
      runtime: canvas.runtime,
      code: canvas.code,
      title: canvas.title,
      ...(state === undefined ? {} : { state }),
      ...(canvas.draft === true ? { draft: true } : {}),
    };
  });

  useMountEffect(() => () => pending.current?.flush());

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
    inject(webView.current, renderNotification(module()));
  }, [ready, canvas.runtime, canvas.code, canvas.title, canvas.draft]);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- injects the color scheme into the WebView shell
  useEffect(() => {
    if (ready) inject(webView.current, hostContextChangedNotification({ theme: scheme }));
  }, [ready, scheme]);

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
        void openWebLink(effect.url).then((opened) =>
          inject(webView.current, openLinkResult(effect.id, !opened)),
        );
        break;
      case "library":
        inject(webView.current, libraryResult(effect.name, shell.libraries[effect.name]));
        break;
      case "state":
        hold(effect.state);
        break;
      case "error":
        setFailure({ code: canvas.code, message: effect.message, fatal: false });
        onError?.(effect.message);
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
          onOpenWindow={(event) => void openWebLink(event.nativeEvent.targetUrl)}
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
              <Loader size={iconSizes.row} color={theme.secondaryLabel} />
            </html.div>
          </View>
        )}
      </View>
      {shown === undefined ? null : (
        <html.div role="status" style={styles.failure}>
          <Glyph name="exclamationmark.circle.fill" size="status" tone="errorInk" />
          <Text size="base" tone="danger" tabular style={styles.failureText}>
            {shown.message}
          </Text>
        </html.div>
      )}
    </>
  );
}

function Notice({ children }: { children: string }) {
  return (
    <html.div role="status" style={styles.notice}>
      <html.span style={[textStyles.content, textTones.secondaryLabel, styles.centered]}>
        {children}
      </html.span>
    </html.div>
  );
}

const styles = css.create({
  loading: {
    display: "flex",
    width: "100%",
    height: "100%",
    alignItems: "center",
    justifyContent: "center",
  },
  notice: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    boxSizing: "border-box",
    minHeight: CANVAS_DEFAULT_HEIGHT,
    padding: space.slot,
  },
  centered: { textAlign: "center" },
  failure: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.control,
    paddingBlock: cards.insetBlock,
    paddingInline: space.slot,
  },
  failureText: { flexShrink: 1 },
});
