import { html } from "react-strict-dom";
import type { SessionId } from "@nyte-ai/sdk";
import type { HeadView } from "@nyte-ai/sdk/client";
import { ActivityIcon } from "../ui/activity-icon.tsx";
import { Disclosure, Row } from "../ui/row.tsx";
import { textStyles } from "../ui/theme.ts";
import { DiffStat } from "./diff-stat.tsx";

/** A full-width transcript row that opens Changed Files. */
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
    <Row
      href={`/changes/${sessionId}`}
      height="line"
      lane="menu"
      accessibilityLabel={`${files}, ${String(added)} added, ${String(removed)} removed`}
      leading={<ActivityIcon kind="changes" />}
      title={<html.span style={textStyles.cardButton}>{files}</html.span>}
      meta={<DiffStat added={added} removed={removed} />}
      trailing={<Disclosure />}
    />
  );
}
