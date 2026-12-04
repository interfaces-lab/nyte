import { useRef } from "react";
import { Keyboard } from "react-native";
import { router, useNavigation } from "expo-router";
import { useMMKVString } from "react-native-mmkv";
import { css, html } from "react-strict-dom";
import type { SessionId } from "@nyte-ai/sdk";
import { useHost, useHostStatus } from "../computers/host-context.tsx";
import { queuedStartCopy } from "../computers/host-status.ts";
import { useTheme, space, iconSizes, textStyles } from "../ui/theme.ts";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import { Loader } from "../ui/loader.tsx";
import { parseWaitingStarts, WAITING_STARTS_KEY } from "./start-journal.ts";
import type { WaitingStart } from "./start-journal.ts";

/** The new chats waiting in the send journal for the active host. */
export function useWaitingStarts(): readonly WaitingStart[] {
  const store = useHost().store;
  const text = useMMKVString(WAITING_STARTS_KEY, store.data)[0];

  return parseWaitingStarts(text);
}

/** Opens a chat the host just started, while New Agent is still on screen. */
export function useOpenStartedChat(): (session: SessionId) => void {
  const navigation = useNavigation();
  const mounted = useRef(true);

  useMountEffect(() => () => {
    mounted.current = false;
  });

  return (session) => {
    if (!mounted.current || !navigation.isFocused()) return;
    Keyboard.dismiss();
    router.replace(`/chat/${session}`);
  };
}

/** The new chats waiting for the host, each with what it is waiting on. */
export function WaitingStartList({ starts }: { starts: readonly WaitingStart[] }) {
  const theme = useTheme();
  const host = useHost().host;
  const status = useHostStatus().status;
  const connected = status.kind === "live" || status.kind === "syncing";

  return (
    <html.div style={styles.list}>
      {starts.map((start) => (
        <html.div key={start.session} style={styles.start}>
          <html.p style={[textStyles.meta, styles.line]}>{`\u201C${start.preview}\u201D`}</html.p>
          <html.div style={styles.status} role="status">
            {connected ? <Loader size={iconSizes.status} color={theme.secondaryLabel} /> : null}
            <html.span style={textStyles.meta}>
              {connected ? "Starting chat\u2026" : queuedStartCopy(host.name)}
            </html.span>
          </html.div>
        </html.div>
      ))}
    </html.div>
  );
}

const styles = css.create({
  list: { display: "flex", flexDirection: "column", gap: space.control },
  start: { display: "flex", flexDirection: "column", gap: space.tight },
  line: { margin: 0, textAlign: "start" },
  status: { display: "flex", flexDirection: "row", alignItems: "center", gap: space.glyphLabel },
});
