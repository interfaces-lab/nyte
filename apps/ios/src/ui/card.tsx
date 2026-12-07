import type { ReactNode } from "react";
import { Pressable } from "react-native";
import { css, html } from "react-strict-dom";
import { Glyph } from "./glyph.tsx";
import { Inset } from "./layout.tsx";
import { opacities, radii, sizes, space, textStyles, textTones, tokens } from "./theme.ts";

/** A group of rows on a quiet tinted fill. */
export function Card({ children }: { children: ReactNode }) {
  return <html.div style={styles.card}>{children}</html.div>;
}

/**
 * A titled group of rows at the screen gutter: the section's name over a card, and an optional
 * link at the end of the name's line, such as "All chats".
 */
export function CardSection({
  title,
  action,
  children,
}: {
  title: string;
  action?: { readonly label: string; readonly run: () => void };
  children: ReactNode;
}) {
  return (
    <Inset>
      <html.section style={styles.section}>
        <html.div style={styles.header}>
          <html.h2 style={[textStyles.sectionLabel, styles.title]}>{title}</html.h2>
          {action === undefined ? null : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={action.label}
              onPress={action.run}
            >
              {({ pressed }) => (
                <html.div style={[styles.action, pressed && styles.pressed]}>
                  <html.span style={[textStyles.sectionLabel, textTones.link]}>
                    {action.label}
                  </html.span>
                  <Glyph name="chevron.right" size="chevron" tone="link" />
                </html.div>
              )}
            </Pressable>
          )}
        </html.div>
        <Card>{children}</Card>
      </html.section>
    </Inset>
  );
}

const styles = css.create({
  card: {
    position: "relative",
    boxSizing: "border-box",
    display: "flex",
    flexDirection: "column",
    overflow: "hidden",
    borderRadius: radii.card,
    borderCurve: "continuous",
    backgroundColor: tokens.opaqueCard,
  },
  section: { display: "flex", flexDirection: "column", gap: space.control },
  header: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: sizes.target,
    paddingInline: space.tight,
  },
  title: { margin: 0 },
  action: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    minWidth: sizes.target,
    minHeight: sizes.target,
  },
  pressed: { opacity: opacities.pressed },
});
