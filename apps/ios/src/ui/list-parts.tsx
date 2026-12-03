import type { ReactNode } from "react";
import { Pressable } from "react-native";
import { css, html } from "react-strict-dom";
import { Glyph } from "./glyph.tsx";
import { Gutter } from "./layout.tsx";
import { Loader } from "./loader.tsx";
import { glyphs, layout, space, states, textStyles, textTones, useTheme } from "./theme.ts";

const HEADER_TOP = 14;

const CONTENT_TOP = 2;

export function ListSectionHeader({ title, trailing }: { title: string; trailing?: ReactNode }) {
  return (
    <Gutter start="inset" end="inset">
      <html.div style={styles.header}>
        <html.h2 style={[textStyles.meta, styles.headerTitle]}>{title}</html.h2>
        {trailing}
      </html.div>
    </Gutter>
  );
}

export function RowContent({ children }: { children: ReactNode }) {
  return (
    <html.span style={[textStyles.content, textTones.secondary, styles.content]}>
      {children}
    </html.span>
  );
}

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
        <Gutter start="column">
          <html.div style={[styles.more, busy && styles.loading, pressed && styles.pressed]}>
            {busy ? (
              <>
                <Loader size={glyphs.status} color={theme.secondaryLabel} />
                <html.span aria-live="polite" style={[textStyles.content, textTones.secondary]}>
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
        </Gutter>
      )}
    </Pressable>
  );
}

export function ListFooter({ text, tone }: { text: string; tone?: "error" }) {
  return (
    <Gutter align="center">
      <html.div style={styles.footer}>
        <html.p
          role={tone === "error" ? "alert" : undefined}
          style={[textStyles.meta, tone === "error" && textTones.error, styles.footerText]}
        >
          {text}
        </html.p>
      </html.div>
    </Gutter>
  );
}

const styles = css.create({
  header: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: layout.controlGap,
    paddingTop: HEADER_TOP,
    paddingBottom: space.hairline,
  },
  headerTitle: { margin: 0, flexShrink: 1, minWidth: 0, lineClamp: 1, textAlign: "start" },
  content: { paddingTop: CONTENT_TOP, lineClamp: 1, textAlign: "start" },
  more: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: layout.glyphLabelGap,
    minHeight: layout.target,
  },
  loading: { gap: layout.controlGap },
  pressed: { opacity: states.pressedOpacity },
  footer: {
    display: "flex",
    flexDirection: "column",
    justifyContent: "center",
    minHeight: layout.target,
  },
  footerText: { margin: 0, textAlign: "center" },
});
