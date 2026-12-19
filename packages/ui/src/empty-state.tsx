import { create, props } from "@stylexjs/stylex";
import { useId } from "react";
import type { ComponentProps, ReactElement, ReactNode } from "react";

import { mergeStyleProps } from "./style.ts";
import type { StyledProps } from "./style.ts";
import type { Restyle } from "./styles/contracts.ts";
import { space } from "./styles/schema.stylex.ts";
import { text } from "./styles/text.stylex.ts";
import { role, type } from "./styles/vars.stylex.ts";

const styles = create({
  root: {
    display: "flex",
    flexDirection: "column",
    gap: space.s5,
    maxWidth: 880,
    marginInline: "auto",
    paddingInline: space.s6,
    paddingBlock: `min(14vh, calc(${space.s8} * 3)) ${space.s6}`,
  },
  section: { display: "flex", flexDirection: "column", gap: space.s0_5, minWidth: 0 },
  title: {
    margin: 0,
    paddingInline: space.s2_5,
    paddingBlockEnd: space.s1,
    color: role.contentTertiary,
    fontWeight: type.weightMedium,
  },
});

/** The props of {@linkcode EmptyState}: a `div`'s props. */
export type EmptyStateProps = StyledProps<ComponentProps<"div">, Restyle<"EmptyState">>;

/**
 * What a pane shows when nothing is open in it: a centred column of places to start, such as a
 * search box and short lists of actions and recent items. Group the lists in `EmptyState.Section`.
 */
export function EmptyState({ className, style, xstyle, ...rest }: EmptyStateProps): ReactElement {
  return <div {...rest} {...mergeStyleProps(props(styles.root, xstyle), className, style)} />;
}

/** The props of `EmptyState.Section`: a `section`'s props and its title. */
export type EmptyStateSectionProps = Omit<
  ComponentProps<"section">,
  "className" | "style" | "title"
> & {
  /** The section's heading, rendered as an `h2` that names the section. */
  readonly title: ReactNode;
};

function EmptyStateSection({ title, children, ...rest }: EmptyStateSectionProps): ReactElement {
  const id = useId();

  return (
    <section aria-labelledby={id} {...rest} {...props(styles.section)}>
      <h2 id={id} {...props(text.xs, styles.title)}>
        {title}
      </h2>
      {children}
    </section>
  );
}

EmptyState.Section = EmptyStateSection;
