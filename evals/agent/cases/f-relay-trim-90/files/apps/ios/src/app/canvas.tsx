import { useState } from "react";
import { Share, Text } from "react-native";
import { WebView } from "react-native-webview";

import { useLiveFold } from "../live/use-live-fold";

/** A canvas an agent drew, live, as tall as its content. Links open the share sheet. */
export function CanvasScreen({ canvas }: { canvas: string }) {
  const state = useLiveFold(`canvas.read/${canvas}`);
  const [height, setHeight] = useState(320);
  const html = state.rows.at(-1)?.detail;
  if (html === undefined) return <Text>Drawing</Text>;
  return (
    <WebView
      injectedJavaScript="window.ReactNativeWebView.postMessage(String(document.body.scrollHeight))"
      onMessage={({ nativeEvent }) => setHeight(Number(nativeEvent.data))}
      onShouldStartLoadWithRequest={({ url }) => {
        if (url === "about:blank") return true;
        void Share.share({ url });
        return false;
      }}
      source={{ html }}
      style={{ height }}
    />
  );
}
