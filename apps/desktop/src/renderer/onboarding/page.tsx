import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { create, props } from "@stylexjs/stylex";
import type { ReactElement, ReactNode } from "react";
import { settings } from "../theme/schema.stylex.ts";
import { settingsPatterns } from "../theme/settings-patterns.stylex.ts";

/** Where the app shows itself on the look page, in window pixels. */
export interface Slot {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** An onboarding page's title and the sentence under it, set as a Settings page title is. */
export function PageHeader({
  title,
  lead,
}: {
  readonly title: string;
  readonly lead: string;
}): ReactElement {
  return (
    <header {...props(styles.header)}>
      <h1 {...props(text["2xl"], settingsPatterns.pageTitle)}>{title}</h1>
      <p {...props(text.sm, settingsPatterns.sectionDescription, styles.lead)}>{lead}</p>
    </header>
  );
}

/** A page in one column, as wide as a Settings page. */
export function Page({
  title,
  lead,
  children,
}: {
  readonly title: string;
  readonly lead: string;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <div {...props(styles.column)}>
      <PageHeader title={title} lead={lead} />
      {children}
    </div>
  );
}

const styles = create({
  column: {
    display: "flex",
    flexDirection: "column",
    gap: settings.sectionGap,
    width: `min(${settings.contentWidth}, calc(100% - 2 * ${settings.contentGutter}))`,
    marginInline: "auto",
    paddingBlock: settings.pagePaddingBlock,
  },
  header: {
    display: "flex",
    flexDirection: "column",
    gap: space.s1_5,
    paddingInline: space.s1,
  },
  lead: { maxWidth: "62ch", margin: 0, textWrap: "pretty" },
});
