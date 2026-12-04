import type { ReactNode } from "react";
import { Pressable } from "react-native";
import { css, html } from "react-strict-dom";
import { Glyph } from "../ui/glyph.tsx";
import { Inset } from "../ui/layout.tsx";
import { Loader } from "../ui/loader.tsx";
import {
  useTheme,
  space,
  sizes,
  iconSizes,
  opacities,
  textStyles,
  textTones,
} from "../ui/theme.ts";

const HEADER_TOP = 14;

/** A project section's heading in the Inbox, with an optional trailing control. */
export function ListSectionHeader({ title, trailing }: { title: string; trailing?: ReactNode }) {
  return (
    <Inset start="sheet" end="sheet">
      <html.div style={styles.header}>
        <html.h2 style={[textStyles.meta, styles.headerTitle]}>{title}</html.h2>
        {trailing}
      </html.div>
    </Inset>
  );
}

/** The Inbox's last row while the host has more chats than are shown. */
export function ShowMore({ busy, onPress }: { busy: boolean; onPress: () => void }) {
  const theme = useTheme();

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={busy ? "Loading" : "Show more"}
      accessibilityState={{ busy }}
      onPress={() => {
        if (!busy) onPress();
      }}
    >
      {({ pressed }) => (
        <Inset start="text">
          <html.div style={[styles.more, busy && styles.loading, pressed && styles.pressed]}>
            {busy ? (
              <>
                <Loader size={iconSizes.status} color={theme.secondaryLabel} />
                <html.span
                  aria-live="polite"
                  style={[textStyles.content, textTones.secondaryLabel]}
                >
                  Loading…
                </html.span>
              </>
            ) : (
              <>
                <html.span style={[textStyles.cardButton, textTones.link]}>Show more</html.span>
                <Glyph name="chevron.down" size="chevron" tone="link" />
              </>
            )}
          </html.div>
        </Inset>
      )}
    </Pressable>
  );
}

const styles = css.create({
  header: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.control,
    paddingTop: HEADER_TOP,
    paddingBottom: space.tight,
  },
  headerTitle: { margin: 0, flexShrink: 1, minWidth: 0, lineClamp: 1, textAlign: "start" },
  more: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.glyphLabel,
    minHeight: sizes.target,
  },
  loading: { gap: space.control },
  pressed: { opacity: opacities.pressed },
});
