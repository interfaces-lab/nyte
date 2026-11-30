import { Link } from "expo-router";
import type { SessionInfo } from "@nyte-ai/sdk";
import { SymbolView } from "expo-symbols";
import type { SFSymbol } from "expo-symbols";
import { Pressable } from "react-native";
import { css, html } from "react-strict-dom";
import { formatWholeDuration, sessionMark } from "@nyte-ai/plugin/client/presentation";
import { controls, list, useTheme, textStyles, tokens, typography } from "../ui/theme.ts";
import type { Theme } from "../ui/theme.ts";
import { hasRun, liveRun } from "../chat/view-helpers.ts";
import { formatActivity, rowStatus } from "./sessions.ts";
import { Spinner } from "../ui/spinner.tsx";

function Meta({ session, now }: { session: SessionInfo; now: number }) {
  const mark = sessionMark(session);
  const run = liveRun(session);

  const clock =
    (mark === "working" || mark === "retrying") && run !== undefined
      ? formatWholeDuration(now - run.startedAt)
      : undefined;

  const lead = rowStatus(session);

  return (
    <html.span
      style={[
        textStyles.caption,
        styles.meta,
        mark === "waiting" && styles.waiting,
        mark === "failed" && styles.failed,
      ]}
    >
      {clock === undefined ? lead : `${lead} \u00B7 ${clock}`}
    </html.span>
  );
}

function glyph(session: SessionInfo, theme: Theme): { name: SFSymbol; color: string } {
  switch (sessionMark(session)) {
    case "waiting":
      return { name: "hand.raised.circle.fill", color: theme.agentAccent };
    case "failed":
      return { name: "exclamationmark.circle.fill", color: theme.danger };
    default:
      return hasRun(session)
        ? { name: "checkmark.circle.fill", color: theme.success }
        : { name: "bubble.left.circle.fill", color: theme.muted };
  }
}

export function SessionGlyph({ session }: { session: SessionInfo }) {
  const theme = useTheme();
  const mark = sessionMark(session);

  if (mark === "working" || mark === "retrying" || mark === "background") {
    return <Spinner size={16} color={mark === "retrying" ? theme.warning : theme.accent} />;
  }

  const { name, color } = glyph(session, theme);

  return <SymbolView name={name} type="hierarchical" size={list.glyph} tintColor={color} />;
}

export function SessionRow({
  session,
  now,
  last = false,
}: {
  session: SessionInfo;
  now: number;
  last?: boolean;
}) {
  const theme = useTheme();

  return (
    <Link href={`/chat/${session.id}`} asChild>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={`${session.name || "New chat"}, ${rowStatus(session)}`}
      >
        {({ pressed }) => (
          <html.div style={[styles.row, pressed && styles.pressed]}>
            <html.div style={styles.leading}>
              <SessionGlyph session={session} />
            </html.div>
            <html.div style={[styles.body, !last && styles.separator]}>
              <html.div style={styles.text}>
                <html.span style={[textStyles.row, styles.title]}>
                  {session.name || "New chat"}
                </html.span>
                <Meta session={session} now={now} />
              </html.div>
              <html.span style={[textStyles.caption, styles.clock]}>
                {formatActivity(session.lastActivityAt, now)}
              </html.span>
              <SymbolView
                name="chevron.right"
                size={controls.iconXs}
                weight="semibold"
                tintColor={theme.interactiveTertiary}
              />
            </html.div>
          </html.div>
        )}
      </Pressable>
    </Link>
  );
}

const styles = css.create({
  row: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    paddingInlineStart: list.groupInset,
    gap: list.leadingGap,
    textDecoration: "none",
  },
  pressed: { backgroundColor: tokens.fill },
  leading: {
    display: "flex",
    width: list.glyph,
    height: `${typography.row.lineHeight}px`,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  body: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
    gap: list.leadingGap,
    minHeight: list.rowHeight,
    paddingBlock: list.groupRowBlock,
    paddingInlineEnd: list.groupInset,
  },
  separator: {
    borderBottomWidth: controls.hairline,
    borderBottomStyle: "solid",
    borderBottomColor: tokens.separator,
  },
  text: {
    display: "flex",
    flexDirection: "column",
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
    gap: list.groupLineGap,
  },
  title: { textAlign: "start", lineClamp: 1 },
  clock: { flexShrink: 0, fontVariant: "tabular-nums" },
  meta: { textAlign: "start", lineClamp: 1, fontVariant: "tabular-nums" },
  waiting: { color: tokens.agentAccent },
  failed: { color: tokens.danger },
});
