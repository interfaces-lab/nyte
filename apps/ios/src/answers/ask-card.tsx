import type { ReactNode } from "react";
import { css, html } from "react-strict-dom";
import { Inset } from "../ui/layout.tsx";
import { cards, radii, sizes, space, tokens } from "../ui/theme.ts";
import { Text } from "@nyte-ai/ui/text";

export function AskCard({ labelledBy, children }: { labelledBy: string; children: ReactNode }) {
  return (
    <Inset start="composer" end="composer">
      <html.div role="group" aria-labelledby={labelledBy} style={styles.card}>
        {children}
      </html.div>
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

export const askStyles = css.create({
  heading: { display: "flex", flexDirection: "column", gap: cards.headerGap },
  asker: { fontWeight: 500 },
  flush: { margin: 0 },
  spacer: { flexGrow: 1 },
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
    padding: cards.questionInset,
    borderWidth: sizes.hairline,
    borderStyle: "solid",
    borderColor: tokens.divider,
    borderRadius: radii.group,
    borderCurve: "continuous",
    backgroundColor: tokens.buttonFill,
  },
});
