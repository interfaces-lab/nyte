import { useEffect, useRef } from "react";
import { AccessibilityInfo } from "react-native";
import { css, html } from "react-strict-dom";
import type { StatusCopy, StatusIcon } from "../computers/host-status.ts";
import { Button } from "../ui/button.tsx";
import { Glyph } from "../ui/glyph.tsx";
import { Inset } from "../ui/layout.tsx";
import { Loader } from "../ui/loader.tsx";
import { Row } from "../ui/row.tsx";
import { useTheme, space, iconSizes, textStyles } from "../ui/theme.ts";
import { updatedLabel } from "./sessions.ts";

/**
 * The Inbox's connection banner: the host status's words, how old the rows are, and what to do
 * about it. It says nothing while the status is quiet, and tells VoiceOver when that changes.
 */
export function InboxBanner({
  copy,
  host,
  updatedAt,
  now,
  onRetry,
  onEdit,
}: {
  copy: StatusCopy;
  host: string;
  updatedAt: number | undefined;
  now: number;
  onRetry: () => void;
  onEdit: () => void;
}) {
  const title = copy.shown ? copy.title : undefined;
  const announced = useRef(title);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- tells VoiceOver when the connection changes
  useEffect(() => {
    const before = announced.current;
    announced.current = title;

    if (title === before) return;
    const message = title ?? `Connected to ${host}`;
    AccessibilityInfo.announceForAccessibilityWithOptions(message, { queue: true });
  }, [title, host]);

  if (!copy.shown) return null;

  const meta = [updatedAt === undefined ? undefined : updatedLabel(updatedAt, now), copy.retry]
    .filter((part) => part !== undefined)
    .join(" \u00B7 ");

  const lines = [copy.detail, meta].filter((line) => line !== undefined && line !== "");

  return (
    <html.div style={styles.banner}>
      <Row
        lane="sheet"
        leading={<StatusMark glyph={copy.glyph} />}
        title={<html.span style={textStyles.rowTitle}>{copy.title}</html.span>}
        subtitle={
          lines.length === 0 ? undefined : (
            <html.div style={styles.lines}>
              {lines.map((line) => (
                <html.span key={line} style={[textStyles.meta, styles.line]}>
                  {line}
                </html.span>
              ))}
            </html.div>
          )
        }
      />
      {copy.action === undefined ? null : (
        <Inset start="sheet">
          <html.div style={styles.actions}>
            {copy.action === "retry" ? (
              <Button label="Try Again" size="regular" variant="secondary" onPress={onRetry} />
            ) : null}
            <Button label="Edit Host" size="regular" variant="plain" onPress={onEdit} />
          </html.div>
        </Inset>
      )}
    </html.div>
  );
}

function StatusMark({ glyph }: { glyph: StatusIcon | undefined }) {
  const theme = useTheme();

  switch (glyph) {
    case "progress":
      return <Loader size={iconSizes.status} color={theme.secondaryLabel} />;
    case "offline":
      return <Glyph name="wifi.slash" size="status" tone="secondaryLabel" />;
    case "warning":
    case undefined:
      return <Glyph name="exclamationmark.triangle.fill" size="status" tone="warningInk" />;
    default: {
      const exhaustive: never = glyph;

      return exhaustive;
    }
  }
}

const styles = css.create({
  banner: {
    display: "flex",
    flexDirection: "column",
    gap: space.tight,
    paddingBlock: space.control,
  },
  lines: { display: "flex", flexDirection: "column" },
  line: { textAlign: "start" },
  actions: {
    display: "flex",
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: space.control,
  },
});
