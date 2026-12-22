import type { ReactNode } from "react";
import { css, html } from "react-strict-dom";
import { Inset } from "../ui/layout.tsx";
import { space, textStyles } from "../ui/theme.ts";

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

export function SectionName({ children }: { children: string }) {
  return <html.h2 style={[textStyles.rowTitle, styles.name]}>{children}</html.h2>;
}

export function SectionCount({ children }: { children: number }) {
  return <html.span style={textStyles.sectionLabel}>{String(children)}</html.span>;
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
