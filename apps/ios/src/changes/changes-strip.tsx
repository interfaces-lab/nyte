import { css, html } from "react-strict-dom";
import type { SessionId } from "@nyte-ai/sdk";
import type { HeadView } from "@nyte-ai/sdk/client";
import { Glyph } from "../ui/glyph.tsx";
import { Inset } from "../ui/layout.tsx";
import { Disclosure, Row } from "../ui/row.tsx";
import { radii, textStyles, tokens } from "../ui/theme.ts";
import { DiffStat } from "./diff-stat.tsx";

/** The card at the end of a finished chat that sums up its changes and opens Changed Files. */
export function ChangesStrip({
  changes,
  sessionId,
}: {
  changes: HeadView["changes"];
  sessionId: SessionId;
}) {
  const added = changes.reduce((total, file) => total + file.added, 0);
  const removed = changes.reduce((total, file) => total + file.removed, 0);
  const files = changes.length === 1 ? "1 file changed" : `${String(changes.length)} files changed`;

  return (
    <Inset>
      <html.div style={styles.card}>
        <Row
          href={`/changes/${sessionId}`}
          height="compact"
          lane="menu"
          separator={false}
          accessibilityLabel={`${files}, ${String(added)} added, ${String(removed)} removed`}
          leading={<Glyph name="doc.fill" size="status" />}
          title={<html.span style={[textStyles.content, styles.label]}>{files}</html.span>}
          meta={<DiffStat added={added} removed={removed} />}
          trailing={<Disclosure />}
        />
      </html.div>
    </Inset>
  );
}

const styles = css.create({
  card: {
    display: "flex",
    flexDirection: "column",
    borderRadius: radii.bubble,
    borderCurve: "continuous",
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: tokens.divider,
    backgroundColor: tokens.groupedCard,
    overflow: "hidden",
  },
  label: { lineClamp: 1, textAlign: "start", fontVariant: "tabular-nums" },
});
