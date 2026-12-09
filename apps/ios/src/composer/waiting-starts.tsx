import { KeyboardController } from "react-native-keyboard-controller";
import { router } from "expo-router";
import { useMMKVString } from "react-native-mmkv";
import { css, html } from "react-strict-dom";
import type { SessionId } from "@nyte-ai/sdk";
import { useHost, useHostStatus } from "../computers/host-context.tsx";
import { queuedStartCopy } from "../computers/host-status.ts";
import { useTheme, space, iconSizes, textStyles } from "../ui/theme.ts";
import { Loader } from "../ui/loader.tsx";
import { parseWaitingStarts, WAITING_STARTS_KEY } from "./start-journal.ts";
import type { WaitingStart } from "./start-journal.ts";

/** The new chats waiting in the send journal for the active host. */
export function useWaitingStarts(): readonly WaitingStart[] {
  const store = useHost().store;
  const text = useMMKVString(WAITING_STARTS_KEY, store.data)[0];

  return parseWaitingStarts(text);
}

/** The start of `session` while the host hasn't started it, or has refused it. */
export function useWaitingStart(session: SessionId): WaitingStart | undefined {
  return useWaitingStarts().find((start) => start.session === session);
}

const DISMISS_RACE_MS = 280;

/**
 * Opens the chat New Agent just queued, without a transition: in New Agent's place when it is a
 * page, or over the Home tab. Waits briefly for the keyboard to finish dismissing when open so
 * `ChatScreen` does not mount mid-dismissal with stale `KeyboardController.state().height`.
 */
export async function openStartingChat(
  session: SessionId,
  opens: "replace" | "push",
): Promise<void> {
  if (KeyboardController.isVisible()) {
    await Promise.race([
      KeyboardController.dismiss({ animated: false }).catch(() => undefined),
      new Promise<void>((resolve) => setTimeout(resolve, DISMISS_RACE_MS)),
    ]);
  }
  const href = { pathname: "/chat/[id]", params: { id: session, from: "new" } } as const;

  if (opens === "replace") router.replace(href);
  else router.push(href);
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
