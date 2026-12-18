import { create, props } from "@stylexjs/stylex";
import type { ComponentProps, ReactElement, ReactNode } from "react";

import type { Gap } from "./stack.tsx";
import { mergeStyleProps } from "./style.ts";
import type { StyledProps } from "./style.ts";
import type { Restyle } from "./styles/contracts.ts";
import { hairline } from "./styles/hairline.stylex.ts";
import { radius, space } from "./styles/schema.stylex.ts";
import { text } from "./styles/text.stylex.ts";
import { role, shadow, type } from "./styles/vars.stylex.ts";

const styles = create({
  root: {
    display: "flex",
    flexDirection: "column",
    minWidth: 0,
    borderRadius: radius.card,
  },
  raised: { "--nyte-hairline-elevation": shadow.shadowSm, backgroundColor: role.bgElevated },
  outline: { backgroundColor: role.bgBase },
  filled: { backgroundColor: role.bgMutedTranslucent },
  floating: { backgroundColor: role.bgElevated, boxShadow: shadow.shadowMdOutline },
  head: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "flex-start",
    justifyContent: "space-between",
    columnGap: space.s3,
    rowGap: space.s2,
    minWidth: 0,
    paddingTop: space.s3,
    paddingInline: space.s4,
  },
  divided: { paddingBottom: space.s3 },
  titles: { display: "flex", flexDirection: "column", gap: space.s0_5, minWidth: 0 },
  title: {
    margin: 0,
    color: role.contentPrimary,
    fontWeight: type.weightSemibold,
    overflowWrap: "break-word",
    textWrap: "balance",
  },
  description: { margin: 0, color: role.contentSecondary, textWrap: "pretty" },
  actions: { display: "flex", alignItems: "center", gap: space.s1, flexShrink: 0 },
  body: { display: "flex", flexDirection: "column", flexGrow: 1, minWidth: 0, minHeight: 0 },
  titled: { paddingTop: space.s3 },
});

const paddings = create({
  0: { padding: 0 },
  2: { padding: space.s2 },
  3: { padding: space.s3 },
  4: { padding: space.s4 },
});

const gaps = create({
  0: { gap: 0 },
  1: { gap: space.s1 },
  2: { gap: space.s2 },
  3: { gap: space.s3 },
  4: { gap: space.s4 },
  6: { gap: space.s6 },
});

const FRAMES = {
  raised: [styles.raised, hairline.ring],
  outline: [styles.outline, hairline.ring],
  filled: styles.filled,
  floating: styles.floating,
} as const;

/** The props of {@linkcode Card}: a `section`'s props, its look, its heading and how it spaces its content. */
export type CardProps = Omit<StyledProps<ComponentProps<"section">, Restyle<"Card">>, "title"> & {
  readonly variant?: keyof typeof FRAMES;
  readonly title?: ReactNode;
  readonly description?: ReactNode;
  readonly actions?: ReactNode;
  readonly padding?: 0 | 2 | 3 | 4;
  readonly gap?: Gap;
};

/** A framed box that holds one group of content, with an optional title, description and actions above it. */
export function Card({
  variant = "raised",
  title,
  description,
  actions,
  padding = 4,
  gap = 2,
  children,
  className,
  style,
  xstyle,
  ...rest
}: CardProps): ReactElement {
  const titled = title !== undefined || actions !== undefined;

  return (
    <section
      {...rest}
      {...mergeStyleProps(props(FRAMES[variant], styles.root, xstyle), className, style)}
    >
      {titled ? (
        <header {...props(styles.head, padding === 0 && [styles.divided, hairline.blockEnd])}>
          <div {...props(styles.titles)}>
            <h3 {...props(text.base, styles.title)}>{title}</h3>
            {description === undefined ? null : (
              <p {...props(text.sm, styles.description)}>{description}</p>
            )}
          </div>
          {actions === undefined ? null : <div {...props(styles.actions)}>{actions}</div>}
        </header>
      ) : null}
      <div
        {...props(
          styles.body,
          paddings[padding],
          gaps[gap],
          titled && padding !== 0 && styles.titled,
        )}
      >
        {children}
      </div>
    </section>
  );
}
