import type { ReactNode } from "react";
import { css, html } from "react-strict-dom";
import { Card } from "../ui/card.tsx";
import { Inset } from "../ui/layout.tsx";
import { cards, sizes, space, tokens, typeScale } from "../ui/theme.ts";
import type { Theme } from "../ui/theme.ts";
import { Text } from "@nyte-ai/ui/text";

export function AskCard({ labelledBy, children }: { labelledBy: string; children: ReactNode }) {
  return (
    <Inset>
      <Card tone="block" inset="none">
        <html.div role="group" aria-labelledby={labelledBy} style={styles.card}>
          {children}
        </html.div>
      </Card>
    </Inset>
  );
}

export function AskNote({
  error,
  away,
  done,
}: {
  error: string | undefined;
  away: string | undefined;
  done: boolean;
}) {
  if (error !== undefined) {
    return (
      <Text size="base" tone="danger" tabular role="alert" style={askStyles.flush}>
        {error}
      </Text>
    );
  }

  if (away === undefined || done) return null;

  return (
    <Text size="base" tone="secondary" tabular role="status" style={askStyles.flush}>
      {away}
    </Text>
  );
}

export function askFieldStyle(theme: Theme) {
  return {
    ...typeScale.content,
    flex: 1,
    fontWeight: "400",
    color: theme.label,
    minHeight: sizes.target,
    paddingVertical: cards.insetBlock,
    paddingHorizontal: cards.optionInline,
  } as const;
}

export const askStyles = css.create({
  heading: { display: "flex", flexDirection: "column", gap: cards.headerGap },
  asker: { fontWeight: 500 },
  flush: { margin: 0 },
  spacer: { flexGrow: 1 },
  plain: { marginInlineStart: -space.sheet },
  well: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    borderRadius: cards.optionRadius,
    borderCurve: "continuous",
    backgroundColor: tokens.groupedCard,
    overflow: "hidden",
  },
  actions: {
    display: "flex",
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: space.control,
    paddingTop: cards.headerGap,
  },
});

const styles = css.create({
  card: {
    display: "flex",
    flexDirection: "column",
    gap: space.control,
    padding: space.slot,
  },
});
