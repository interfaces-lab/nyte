import { Pressable } from "react-native";
import { css, html } from "react-strict-dom";
import { SymbolView } from "expo-symbols";
import type { HostStatus, StatusCopy } from "../computers/host-status.ts";
import { Glyph } from "./glyph.tsx";
import { Loader } from "./loader.tsx";
import {
  iconSizes,
  opacities,
  sizes,
  space,
  textStyles,
  textTones,
  tokens,
  useTheme,
} from "./theme.ts";

type HostMark = "progress" | "offline" | "away" | "blocked";

const LINE_HEIGHT = 40;

const DOT_RING = 2;

const DOT_BOX = 8 + DOT_RING * 2;

const OFFLINE_BADGE = 12;

const OFFLINE_GLYPH = 10;

/**
 * The host's connection status as one line of secondary text, at the top of the Inbox and above
 * the chat composer. It says nothing while the host is live, scrolls with its list, and opens the
 * connection sheet when tapped. Its words come from `statusCopy`, like every other indicator's.
 */
export function StatusLine({
  status,
  copy,
  updated,
  onPress,
}: {
  status: HostStatus;
  copy: StatusCopy;
  /** How old what the screen shows is, such as "Updated 3h ago", while the host isn't answering. */
  updated?: string;
  onPress: () => void;
}) {
  const mark = hostMark(status, copy);

  if (!copy.shown || mark === undefined) return null;

  const text = [copy.title, copy.retry, updated]
    .filter((part) => part !== undefined)
    .join(" \u00B7 ");

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={text}
      accessibilityHint="Shows the connection"
      onPress={onPress}
    >
      {({ pressed }) => (
        <html.div style={[styles.line, pressed && styles.pressed]}>
          <html.div style={styles.slot}>
            <LineGlyph mark={mark} />
          </html.div>
          <html.div style={styles.words}>
            <html.span style={[textStyles.content, textTones.secondaryLabel, styles.text]}>
              {text}
            </html.span>
            <Glyph name="chevron.right" size="chevron" tone="tertiaryLabel" />
          </html.div>
        </html.div>
      )}
    </Pressable>
  );
}

/**
 * The host chip's status badge: a loader while dialling, an amber dot while the host is away, a
 * red dot when it needs the person, and no network as `wifi.slash`. Nothing while live. The chip
 * places it.
 */
export function HostStatusBadge({ status, copy }: { status: HostStatus; copy: StatusCopy }) {
  const theme = useTheme();
  const mark = hostMark(status, copy);

  if (!copy.shown) return null;

  switch (mark) {
    case undefined:
      return null;
    case "progress":
      return <Loader size={iconSizes.status} color={theme.secondaryLabel} />;
    case "offline":
      return (
        <html.div style={styles.offlineBadge} aria-hidden>
          <SymbolView
            name="wifi.slash"
            size={OFFLINE_GLYPH}
            weight="semibold"
            tintColor={theme.secondaryLabel}
          />
        </html.div>
      );
    case "away":
      return <html.div style={[styles.dot, styles.awayDot]} aria-hidden />;
    case "blocked":
      return <html.div style={[styles.dot, styles.blockedDot]} aria-hidden />;
    default: {
      const exhaustive: never = mark;

      return exhaustive;
    }
  }
}

function hostMark(status: HostStatus, copy: StatusCopy): HostMark | undefined {
  if (status.kind === "blocked") return "blocked";

  switch (copy.glyph) {
    case undefined:
      return undefined;
    case "progress":
      return "progress";
    case "offline":
      return "offline";
    case "warning":
      return "away";
    default: {
      const exhaustive: never = copy.glyph;

      return exhaustive;
    }
  }
}

function LineGlyph({ mark }: { mark: HostMark }) {
  const theme = useTheme();

  switch (mark) {
    case "progress":
      return <Loader size={iconSizes.status} color={theme.secondaryLabel} />;
    case "offline":
      return <Glyph name="wifi.slash" size="status" tone="secondaryLabel" />;
    case "away":
      return <Glyph name="exclamationmark.triangle.fill" size="status" tone="warningInk" />;
    case "blocked":
      return <Glyph name="exclamationmark.circle.fill" size="status" tone="errorInk" />;
    default: {
      const exhaustive: never = mark;

      return exhaustive;
    }
  }
}

const styles = css.create({
  line: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.slot,
    minHeight: LINE_HEIGHT,
    paddingBlock: space.control,
    paddingInline: space.gutter,
  },
  pressed: { opacity: opacities.pressed },
  slot: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    width: sizes.glyphSlot,
  },
  words: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 0,
    minWidth: 0,
    gap: space.glyphLabel,
  },
  text: { flexShrink: 1, minWidth: 0, textAlign: "start" },
  dot: {
    width: DOT_BOX,
    height: DOT_BOX,
    borderRadius: DOT_BOX / 2,
    borderWidth: DOT_RING,
    borderStyle: "solid",
    borderColor: tokens.elevated,
  },
  awayDot: { backgroundColor: tokens.warningInk },
  blockedDot: { backgroundColor: tokens.errorInk },
  offlineBadge: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    width: OFFLINE_BADGE,
    height: OFFLINE_BADGE,
    borderRadius: OFFLINE_BADGE / 2,
    backgroundColor: tokens.elevated,
  },
});
