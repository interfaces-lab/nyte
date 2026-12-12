import { useEffect, useRef } from "react";
import { AccessibilityInfo } from "react-native";
import type { SFSymbol } from "expo-symbols";
import { useIsFocused } from "expo-router";
import { css, html } from "react-strict-dom";
import { useHost } from "../computers/host-context.tsx";
import type { StatusCopy, StatusIcon } from "../computers/host-status.ts";
import { useClockValue } from "../computers/second-clock.ts";
import { updatedLabel } from "../inbox/sessions.ts";
import { Glyph } from "./glyph.tsx";
import type { Tone } from "./theme.ts";
import { sizes, space, textStyles, textTones, tokens } from "./theme.ts";

const BANNERS = {
  progress: { icon: "arrow.triangle.2.circlepath", tone: "link" },
  warning: { icon: "desktopcomputer.trianglebadge.exclamationmark", tone: "warningInk" },
  offline: { icon: "wifi.slash", tone: "errorInk" },
  blocked: { icon: "lock.fill", tone: "link" },
} as const satisfies Record<StatusIcon, { icon: SFSymbol; tone: Tone }>;

/** One passive connection announcement for the whole tab stack. */
export function StatusLine({
  copy,
  topBleed,
  savedAt,
}: {
  copy: StatusCopy;
  topBleed: number;
  savedAt?: number;
}) {
  useStatusAnnouncement(copy);
  const saved = useClockValue(copy.shown && savedAt !== undefined, (now) =>
    savedAt === undefined ? "" : ` · ${updatedLabel(savedAt, now, "Saved")}`,
  );
  if (!copy.shown || copy.glyph === undefined) return null;
  const { icon, tone } = BANNERS[copy.glyph];

  return (
    <html.div
      style={[
        styles.banner,
        styles.bleed(topBleed),
        copy.glyph === "warning" && styles.warning,
        copy.glyph === "offline" && styles.offline,
      ]}
    >
      <html.div aria-hidden>
        <Glyph name={icon} tone={tone} />
      </html.div>
      <html.span style={[textStyles.hostName, textTones[tone], styles.text]}>
        {copy.title}
        {saved}
      </html.span>
    </html.div>
  );
}

function useStatusAnnouncement(copy: StatusCopy) {
  const focused = useIsFocused();
  const hostName = useHost().host.name;
  const title = copy.shown ? copy.title : undefined;
  const announced = useRef(title);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- VoiceOver is the outside system kept in step with the connection's words
  useEffect(() => {
    const before = announced.current;
    announced.current = title;

    if (!focused || title === before) return;
    AccessibilityInfo.announceForAccessibilityWithOptions(title ?? `Connected to ${hostName}`, {
      queue: true,
    });
  }, [focused, title, hostName]);
}

const styles = css.create({
  banner: {
    display: "flex",
    boxSizing: "border-box",
    flexDirection: "row",
    gap: space.control,
    justifyContent: "center",
    alignItems: "center",
    paddingInline: space.gutter,
    paddingBottom: space.control,
    backgroundColor: tokens.bannerSurface,
    borderBottomWidth: sizes.hairline,
    borderBottomStyle: "solid",
    borderBottomColor: tokens.divider,
  },
  bleed: (inset: number) => ({ paddingTop: inset + space.control, minHeight: inset + 54 }),
  offline: { backgroundColor: tokens.bannerErrorSurface },
  warning: {
    backgroundColor: tokens.bannerOfflineSurface,
    borderBottomColor: tokens.bannerOfflineRule,
  },
  text: { textAlign: "center", flexShrink: 1 },
});
