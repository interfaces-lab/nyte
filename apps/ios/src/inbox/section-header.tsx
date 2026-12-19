import type { ReactNode } from "react";
import { css, html } from "react-strict-dom";
import { Inset } from "../ui/layout.tsx";
import { SkeletonLine } from "../ui/skeleton.tsx";
import { space, textStyles, typeScale } from "../ui/theme.ts";

/**
 * A section's name and count above its chats. Every section but the `first` gets extra room above
 * it. {@link SectionHeaderPlaceholder} draws the same frame with bars in it while the list loads.
 */
export function SectionHeader({
  first,
  name,
  count,
}: {
  first: boolean;
  name: ReactNode;
  count: ReactNode;
}) {
  return (
    <Inset start="composer" end="composer">
      <html.div style={[styles.header, !first && styles.nextSection]}>
        {name}
        {count}
      </html.div>
    </Inset>
  );
}

/** A section's name, as a heading for VoiceOver. */
export function SectionName({ children }: { children: string }) {
  return <html.h2 style={[textStyles.rowTitle, styles.name]}>{children}</html.h2>;
}

/** How many chats a section holds, beside its name. */
export function SectionCount({ children }: { children: number }) {
  return <html.span style={textStyles.sectionLabel}>{String(children)}</html.span>;
}

const NAME_WIDTH = 76;

const COUNT_WIDTH = 10;

/** A section header's placeholder: bars where the name and the count will be. */
export function SectionHeaderPlaceholder({ first }: { first: boolean }) {
  return (
    <SectionHeader
      first={first}
      name={<SkeletonLine line={typeScale.rowTitle} width={NAME_WIDTH} />}
      count={<SkeletonLine line={typeScale.sectionLabel} width={COUNT_WIDTH} />}
    />
  );
}

const styles = css.create({
  header: {
    display: "flex",
    flexDirection: "row",
    alignItems: "baseline",
    gap: space.control,
    paddingBlock: space.control,
  },
  nextSection: { paddingTop: space.turn },
  name: { margin: 0, flexShrink: 1, minWidth: 0, textAlign: "start" },
});
