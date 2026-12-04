import { useState } from "react";
import { AppState, ScrollView, StyleSheet } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { css, html } from "react-strict-dom";
import type { PendingHost } from "../computers/host-context.tsx";
import { HostSheets, useScanStart } from "../computers/host-sheets.tsx";
import type { HostSheet } from "../computers/host-sheets.tsx";
import { useReachability } from "../computers/network.ts";
import { Bar } from "../ui/layout.tsx";
import { SessionRowsSkeleton } from "../ui/skeleton.tsx";
import { space, tokens } from "../ui/theme.ts";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import { HostMenu } from "./host-menu.tsx";
import { InboxBanner, useShownStatus } from "./inbox-banner.tsx";
import type { InboxStatus } from "./inbox-banner.tsx";
import { readInbox } from "./inbox-cache.ts";
import { tickWhileForeground } from "./inbox-clock.ts";
import { ProjectList } from "./project-section.tsx";
import { groupByProject } from "./sessions.ts";

/**
 * The Inbox the host showed last, drawn while the first connection comes up. Its rows don't open
 * until the host answers, and the banner says why and offers the way back.
 */
export function PendingInbox({ host }: { host: PendingHost }) {
  const { connection, attempt } = host;
  const insets = useSafeAreaInsets();
  const reachability = useReachability();
  const [saved] = useState(() => readInbox(connection.url));
  const [now, setNow] = useState(() => Date.now());
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const [sheet, setSheet] = useState<HostSheet>();
  const scan = useScanStart(setSheet);

  useMountEffect(() => tickWhileForeground({ appState: AppState, tick: () => setNow(Date.now()) }));

  const status: InboxStatus =
    reachability.kind === "offline"
      ? { kind: "offline" }
      : attempt.kind === "connecting"
        ? { kind: "connecting" }
        : {
            kind: "unreachable",
            retrying: attempt.kind === "retrying",
            retryAt: attempt.kind === "waiting" ? attempt.retryAt : undefined,
            detail:
              attempt.kind === "waiting" && attempt.failure.kind === "unexpected"
                ? attempt.failure.detail
                : undefined,
          };

  const shown = useShownStatus(status);
  const groups = groupByProject((saved?.sessions ?? []).filter((session) => !session.archived));

  const toggle = (workspace: string) =>
    setCollapsed((previous) => {
      const next = new Set(previous);

      if (!next.delete(workspace)) next.add(workspace);

      return next;
    });

  return (
    <html.div style={[styles.screen, styles.top(insets.top)]}>
      <Bar>
        <HostMenu
          connection={connection}
          hosts={host.hosts}
          client={undefined}
          warning={
            shown.kind === "offline"
              ? "offline"
              : shown.kind === "unreachable"
                ? "unreachable"
                : undefined
          }
          switchTo={host.switchTo}
          onScan={() => void scan()}
          onAdd={() => setSheet({ kind: "connect", initial: undefined })}
          onForget={() => void host.disconnect()}
        />
      </Bar>
      <ScrollView style={scroll.fill} contentContainerStyle={scroll.content}>
        <InboxBanner
          status={shown}
          host={connection.name}
          updatedAt={saved?.savedAt}
          onRetry={host.retry}
          onEdit={() => setSheet({ kind: "edit", connection })}
        />
        {saved === undefined ? (
          <SessionRowsSkeleton />
        ) : (
          <ProjectList
            groups={groups}
            names={saved.names}
            now={now}
            seenAt={shown.kind === "live" ? undefined : saved.savedAt}
            open={false}
            collapsed={collapsed}
            onToggle={toggle}
          />
        )}
      </ScrollView>
      <HostSheets sheet={sheet} onChange={setSheet} />
    </html.div>
  );
}

const scroll = StyleSheet.create({
  fill: { flex: 1 },
  content: { flexGrow: 1, paddingBottom: space.turn },
});

const styles = css.create({
  screen: {
    display: "flex",
    flexDirection: "column",
    width: "100%",
    height: "100%",
    backgroundColor: tokens.paper,
  },
  top: (inset: number) => ({ paddingTop: inset }),
});
