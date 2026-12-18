import type { ComponentProps, ReactElement } from "react";
import { css, html } from "react-strict-dom";

import type { CardOptions } from "./card.types.ts";
import { Text } from "./text.native.tsx";
import { hairline, radius, role, shadow, space, text } from "./tokens.native.ts";

const ring = {
  borderWidth: hairline,
  borderStyle: "solid",
  borderColor: role.strokeQuaternary,
} as const;

const styles = css.create({
  root: {
    display: "flex",
    flexDirection: "column",
    minWidth: 0,
    borderRadius: radius.card,
    borderCurve: "continuous",
  },
  head: {
    display: "flex",
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "flex-start",
    justifyContent: "space-between",
    columnGap: space.s3,
    rowGap: space.s2,
    minWidth: 0,
    paddingTop: space.s3,
    paddingInline: space.s4,
  },
  divided: {
    paddingBottom: space.s3,
    borderBottomWidth: hairline,
    borderBottomStyle: "solid",
    borderBottomColor: role.strokeQuaternary,
  },
  titles: { display: "flex", flexDirection: "column", gap: space.s0_5, flexShrink: 1, minWidth: 0 },
  title: {
    margin: 0,
    fontSize: text.base.fontSize,
    lineHeight: `${text.base.lineHeight}px`,
    fontWeight: 600,
    color: role.contentPrimary,
  },
  actions: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.s1,
    flexShrink: 0,
  },
  body: { display: "flex", flexDirection: "column", flexGrow: 1, minWidth: 0, minHeight: 0 },
  titled: { paddingTop: space.s3 },
});

const frames = css.create({
  raised: { ...ring, backgroundColor: role.bgElevated, boxShadow: shadow.sm },
  outline: { ...ring, backgroundColor: role.bgBase },
  filled: { backgroundColor: role.bgMutedTranslucent },
  floating: { ...ring, backgroundColor: role.bgElevated, boxShadow: shadow.lg },
});

const paddings = css.create({
  0: { padding: 0 },
  2: { padding: space.s2 },
  3: { padding: space.s3 },
  4: { padding: space.s4 },
});

const gaps = css.create({
  0: { gap: 0 },
  1: { gap: space.s1 },
  2: { gap: space.s2 },
  3: { gap: space.s3 },
  4: { gap: space.s4 },
  6: { gap: space.s6 },
});

/** The props of {@linkcode Card}: an `html.section`'s props, its look, its heading and its spacing. */
export type CardProps = Omit<ComponentProps<typeof html.section>, "title"> & CardOptions;

/** A framed box that holds one group of content, with an optional title, description and actions above it. */
export function Card({
  variant = "raised",
  title,
  description,
  actions,
  padding = 4,
  gap = 2,
  children,
  style,
  ...rest
}: CardProps): ReactElement {
  const titled = title !== undefined || actions !== undefined;

  return (
    <html.section {...rest} style={[styles.root, frames[variant], style]}>
      {titled ? (
        <html.header style={[styles.head, padding === 0 && styles.divided]}>
          <html.div style={styles.titles}>
            <html.h3 style={styles.title}>{title}</html.h3>
            {description === undefined ? null : (
              <Text size="sm" tone="secondary">
                {description}
              </Text>
            )}
          </html.div>
          {actions === undefined ? null : <html.div style={styles.actions}>{actions}</html.div>}
        </html.header>
      ) : null}
      <html.div
        style={[
          styles.body,
          paddings[padding],
          gaps[gap],
          titled && padding !== 0 && styles.titled,
        ]}
      >
        {children}
      </html.div>
    </html.section>
  );
}
