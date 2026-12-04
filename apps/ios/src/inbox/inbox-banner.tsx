import { useEffect, useState } from "react";
import { AccessibilityInfo } from "react-native";
import { css, html } from "react-strict-dom";
import type { SFSymbol } from "expo-symbols";
import { OFFLINE_COPY } from "../computers/connect-copy.ts";
import { Button } from "../ui/button.tsx";
import { Glyph } from "../ui/glyph.tsx";
import { Gutter } from "../ui/layout.tsx";
import { Loader } from "../ui/loader.tsx";
import { Lane, Row } from "../ui/row.tsx";
import { glyphs, layout, space, textStyles, useTheme } from "../ui/theme.ts";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import { formatActivity } from "./sessions.ts";

/** How current the Inbox is. Anything but `live` means its rows are what the host said last. */
export type InboxStatus =
  | { readonly kind: "live" }
  | { readonly kind: "offline" }
  | { readonly kind: "connecting" }
  | {
      readonly kind: "away";
      readonly since: number;
      readonly retryAt: number | undefined;
      readonly message: string | undefined;
    }
  | {
      readonly kind: "unreachable";
      readonly retryAt: number | undefined;
      readonly retrying: boolean;
      readonly detail: string | undefined;
    }
  | { readonly kind: "refused"; readonly message: string };

const GRACE_MS = 1000;

const UNREACHABLE_MS = 10_000;

const TICK_MS = 1000;

/** `status` once the Inbox has been away from live past the grace period. Being offline shows at once. */
export function useShownStatus(status: InboxStatus): InboxStatus {
  const away = status.kind !== "live";
  const [lasted, setLasted] = useState(false);

  if (!away && lasted) setLasted(false);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- reveals a lost connection only after it lasts
  useEffect(() => {
    if (!away) return;
    const timer = setTimeout(() => setLasted(true), GRACE_MS);

    return () => clearTimeout(timer);
  }, [away]);

  return lasted || status.kind === "offline" ? status : { kind: "live" };
}

/**
 * The Inbox's connection banner: what's happening, how old the rows are, and what to do about it.
 * It says nothing while the Inbox is live, and tells VoiceOver when that changes.
 */
export function InboxBanner(props: {
  status: InboxStatus;
  host: string;
  updatedAt: number | undefined;
  onRetry: () => void;
  onEdit: () => void;
}) {
  const shown = props.status.kind !== "live";
  const title = bannerCopy(props.status, props.host, undefined)?.title;
  const [said, setSaid] = useState<{ title: string | undefined; message: string | undefined }>({
    title: undefined,
    message: undefined,
  });

  if (title !== said.title) {
    setSaid({
      title,
      message: title ?? (said.title === undefined ? undefined : `Connected to ${props.host}`),
    });
  }

  // oxlint-disable-next-line nyte-code/no-direct-effect -- tells VoiceOver when the connection changes
  useEffect(() => {
    if (said.message !== undefined) {
      AccessibilityInfo.announceForAccessibilityWithOptions(said.message, { queue: true });
    }
  }, [said]);

  return shown ? <Banner {...props} /> : null;
}

function Banner({
  status,
  host,
  updatedAt,
  onRetry,
  onEdit,
}: {
  status: InboxStatus;
  host: string;
  updatedAt: number | undefined;
  onRetry: () => void;
  onEdit: () => void;
}) {
  const theme = useTheme();
  const now = useSecondClock();
  const copy = bannerCopy(status, host, now);

  if (copy === undefined) return null;

  const lines = [
    copy.detail,
    [updatedAt === undefined ? undefined : updatedLine(updatedAt, now), copy.retry]
      .filter((part) => part !== undefined)
      .join(" \u00B7 "),
  ].filter((line) => line !== undefined && line !== "");

  return (
    <html.div style={styles.banner}>
      <Lane kind="status">
        <Row
          leading={
            copy.glyph === "loader" ? (
              <Loader size={glyphs.status} color={theme.secondaryLabel} />
            ) : (
              <Glyph name={copy.glyph} size="status" tone={copy.tone} />
            )
          }
          title={<html.span style={textStyles.rowTitle}>{copy.title}</html.span>}
          subtitle={
            lines.length === 0 ? undefined : (
              <html.div style={styles.lines}>
                {lines.map((line) => (
                  <html.span key={line} style={[textStyles.meta, styles.line]}>
                    {line}
                  </html.span>
                ))}
              </html.div>
            )
          }
        />
      </Lane>
      {copy.actions ? (
        <Gutter start="inset">
          <html.div style={styles.actions}>
            <Button
              label="Try Again"
              size="compact"
              variant="secondary"
              busy={copy.busy}
              onPress={onRetry}
            />
            <Button label="Edit Host" size="compact" variant="plain" onPress={onEdit} />
          </html.div>
        </Gutter>
      ) : null}
    </html.div>
  );
}

interface BannerCopy {
  readonly title: string;
  readonly glyph: SFSymbol | "loader";
  readonly tone: "secondaryLabel" | "retrying";
  readonly detail: string | undefined;
  readonly retry: string | undefined;
  readonly actions: boolean;
  readonly busy: boolean;
}

function bannerCopy(
  status: InboxStatus,
  host: string,
  now: number | undefined,
): BannerCopy | undefined {
  switch (status.kind) {
    case "live":
      return undefined;
    case "offline":
      return {
        title: OFFLINE_COPY.title,
        glyph: "wifi.slash",
        tone: "secondaryLabel",
        detail: undefined,
        retry: undefined,
        actions: false,
        busy: false,
      };
    case "connecting":
      return {
        title: `Connecting to ${host}\u2026`,
        glyph: "loader",
        tone: "secondaryLabel",
        detail: undefined,
        retry: undefined,
        actions: false,
        busy: false,
      };
    case "away": {
      const lost =
        status.message === undefined && now !== undefined && now - status.since >= UNREACHABLE_MS;

      return {
        title: status.message ?? (lost ? `Can\u2019t reach ${host}` : "Reconnecting\u2026"),
        glyph: lost ? "exclamationmark.triangle.fill" : "loader",
        tone: lost ? "retrying" : "secondaryLabel",
        detail: undefined,
        retry: lost ? retryLine(status.retryAt, now) : undefined,
        actions: lost,
        busy: false,
      };
    }
    case "unreachable":
      return {
        title: `Can\u2019t reach ${host}`,
        glyph: "exclamationmark.triangle.fill",
        tone: "retrying",
        detail: status.detail,
        retry: status.retrying ? "Retrying\u2026" : retryLine(status.retryAt, now),
        actions: true,
        busy: status.retrying,
      };
    case "refused":
      return {
        title: status.message,
        glyph: "exclamationmark.triangle.fill",
        tone: "retrying",
        detail: undefined,
        retry: undefined,
        actions: true,
        busy: false,
      };
    default: {
      const exhaustive: never = status;

      return exhaustive;
    }
  }
}

function retryLine(retryAt: number | undefined, now: number | undefined): string | undefined {
  if (retryAt === undefined || now === undefined) return undefined;
  const seconds = Math.ceil((retryAt - now) / 1000);

  return seconds > 0 ? `Retrying in ${String(seconds)}s` : "Retrying\u2026";
}

function updatedLine(at: number, now: number): string {
  const ago = formatActivity(at, now);

  if (ago === "Now") return "Updated just now";

  return /^\d/u.test(ago) ? `Updated ${ago} ago` : `Updated ${ago}`;
}

function useSecondClock(): number {
  const [now, setNow] = useState(() => Date.now());

  useMountEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);

    return () => clearInterval(timer);
  });

  return now;
}

const styles = css.create({
  banner: {
    display: "flex",
    flexDirection: "column",
    gap: space.hairline,
    paddingBlock: space.control,
  },
  lines: { display: "flex", flexDirection: "column" },
  line: { textAlign: "start" },
  actions: {
    display: "flex",
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: layout.controlGap,
  },
});
