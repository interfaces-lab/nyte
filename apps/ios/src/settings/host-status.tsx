import { css, html } from "react-strict-dom";
import type { ClientConnection } from "@nyte-ai/sdk/client";
import { useLink } from "../computers/live.ts";
import { Glyph } from "../ui/glyph.tsx";
import { Loader } from "../ui/loader.tsx";
import { glyphs, layout, space, textStyles, textTones, useTheme } from "../ui/theme.ts";

export type HostStatus = "checking" | "connected" | "unreachable" | "refused";

export const statusLabels: Record<HostStatus, string> = {
  checking: "Checking…",
  connected: "Connected",
  refused: "Not accepted",
  unreachable: "Unreachable",
};

export function useHostStatus(client: ClientConnection): HostStatus {
  const link = useLink(client);

  if (link.kind === "connecting" || link.kind === "away") return "checking";

  if (link.kind === "refused" && link.reason === "auth") return "refused";

  if (link.kind === "refused" || link.kind === "closed") return "unreachable";

  return "connected";
}

export function HostState({ status }: { status: HostStatus }) {
  const theme = useTheme();

  if (status === "connected") {
    return (
      <html.span style={[textStyles.meta, textTones.success, styles.text]} aria-live="polite">
        {statusLabels.connected}
      </html.span>
    );
  }

  const failed = status !== "checking";

  return (
    <html.div
      style={[styles.state, failed ? styles.failedGap : styles.checkingGap]}
      aria-live="polite"
    >
      {failed ? (
        <Glyph name="exclamationmark.circle.fill" size="chevron" tone="failed" />
      ) : (
        <Loader size={glyphs.chevron} color={theme.secondaryLabel} />
      )}
      <html.span style={[textStyles.meta, failed ? textTones.error : null, styles.text]}>
        {statusLabels[status]}
      </html.span>
    </html.div>
  );
}

const styles = css.create({
  text: { textAlign: "start", lineClamp: 1 },
  state: { display: "flex", flexDirection: "row", alignItems: "center", flexShrink: 1 },
  failedGap: { gap: space.hairline },
  checkingGap: { gap: layout.glyphLabelGap },
});
