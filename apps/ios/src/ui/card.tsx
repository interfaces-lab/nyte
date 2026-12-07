import type { ReactNode } from "react";
import { Pressable } from "react-native";
import { css, html } from "react-strict-dom";
import { Glyph } from "./glyph.tsx";
import { Inset } from "./layout.tsx";
import { opacities, radii, space, textStyles, textTones, tokens } from "./theme.ts";

/** A white card of rows, as v2 groups chats: rounded, with a hairline edge and a soft lift. */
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
              hitSlop={space.slot}
              onPress={action.run}
            >
              {({ pressed }) => (
                <html.span style={[styles.action, pressed && styles.pressed]}>
                  <html.span style={[textStyles.sectionLabel, textTones.link]}>
                    {action.label}
                  </html.span>
                  <Glyph name="chevron.right" size="chevron" tone="link" />
                </html.span>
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
    display: "flex",
    flexDirection: "column",
    overflow: "hidden",
    borderRadius: radii.card,
    backgroundColor: tokens.groupedCard,
    boxShadow: tokens.cardShadow,
  },
  section: { display: "flex", flexDirection: "column", gap: space.control },
  header: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingInline: space.tight,
  },
  title: { margin: 0 },
  action: { display: "flex", flexDirection: "row", alignItems: "center", gap: 2 },
  pressed: { opacity: opacities.pressed },
});
