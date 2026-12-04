import { useState } from "react";
import { ScrollView } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { css, html } from "react-strict-dom";
import { Button } from "../ui/button.tsx";
import { EmptyState } from "../ui/empty-state.tsx";
import { Gutter } from "../ui/layout.tsx";
import { space, textStyles, textTones, tokens } from "../ui/theme.ts";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import { failureCopy, OFFLINE_COPY, PAIR_COPY } from "./connect-copy.ts";
import type { HostRecovery } from "./host-context.tsx";
import { useReachability } from "./network.ts";
import { AppMark } from "./nyte-mark.tsx";

export function ConnectWelcome({
  notice,
  recovery,
  onScan,
  onManual,
}: {
  notice: string | undefined;
  recovery: HostRecovery | undefined;
  onScan: () => void;
  onManual: () => void;
}) {
  const insets = useSafeAreaInsets();

  return (
    <ScrollView contentInsetAdjustmentBehavior="never" contentContainerStyle={scrollContent}>
      <html.div style={[styles.page, styles.safeArea(insets.top, insets.bottom)]}>
        {recovery === undefined ? (
          <Pairing notice={notice} onScan={onScan} onManual={onManual} />
        ) : (
          <Unreachable recovery={recovery} onEdit={onManual} />
        )}
      </html.div>
    </ScrollView>
  );
}

function Pairing({
  notice,
  onScan,
  onManual,
}: {
  notice: string | undefined;
  onScan: () => void;
  onManual: () => void;
}) {
  return (
    <>
      <html.div style={styles.middle}>
        <Gutter start="answer" end="answer">
          <html.div style={styles.intro}>
            <html.div style={styles.mark}>
              <AppMark />
            </html.div>
            <html.h1 style={[textStyles.title, styles.centered]}>{PAIR_COPY.title}</html.h1>
            <html.p style={[textStyles.content, textTones.secondary, styles.centered]}>
              {PAIR_COPY.body}
            </html.p>
          </html.div>
        </Gutter>
      </html.div>
      <Gutter start="inset" end="inset">
        <html.div style={styles.actions}>
          {notice === undefined ? null : (
            <html.p role="alert" style={[textStyles.content, textTones.secondary, styles.notice]}>
              {notice}
            </html.p>
          )}
          <Button label="Scan Pairing Code" onPress={onScan} />
          <Button label="Connect Manually" variant="secondary" onPress={onManual} />
        </html.div>
      </Gutter>
    </>
  );
}

function Unreachable({ recovery, onEdit }: { recovery: HostRecovery; onEdit: () => void }) {
  const [forgetting, setForgetting] = useState(false);
  const offline = useReachability().kind === "offline";
  const copy = offline ? OFFLINE_COPY : failureCopy(recovery.failure, recovery.connection.name);

  return (
    <>
      <html.div style={[styles.middle, styles.lifted]}>
        <EmptyState
          title={copy.title}
          description={copy.body}
          systemImage={offline ? "wifi.slash" : "desktopcomputer.trianglebadge.exclamationmark"}
        >
          <Button
            label="Try Again"
            size="compact"
            busy={recovery.retrying}
            onPress={recovery.retry}
          />
          <Button label="Edit Host" size="compact" variant="secondary" onPress={onEdit} />
        </EmptyState>
        {offline || recovery.retryAt === undefined ? null : (
          <RetryCountdown retryAt={recovery.retryAt} />
        )}
      </html.div>
      <Gutter>
        <html.div style={styles.recovery}>
          {recovery.others.map((other) => (
            <Button
              key={other.url}
              label={`Switch to ${other.name}`}
              variant="secondary"
              onPress={() => void recovery.switchTo(other)}
            />
          ))}
          <Button
            label="Forget This Host"
            variant="plain"
            destructive
            busy={forgetting}
            onPress={() => {
              setForgetting(true);
              void recovery.disconnect().finally(() => setForgetting(false));
            }}
          />
        </html.div>
      </Gutter>
    </>
  );
}

function RetryCountdown({ retryAt }: { retryAt: number }) {
  const [now, setNow] = useState(() => Date.now());

  useMountEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);

    return () => clearInterval(timer);
  });

  const seconds = Math.ceil((retryAt - now) / 1000);

  return (
    <html.p style={[textStyles.meta, styles.centered]}>
      {seconds > 0 ? `Retrying in ${String(seconds)}s` : "Retrying\u2026"}
    </html.p>
  );
}

const scrollContent = { flexGrow: 1 } as const;

const styles = css.create({
  page: {
    display: "flex",
    flexDirection: "column",
    flexGrow: 1,
    backgroundColor: tokens.paper,
  },
  safeArea: (top: number, bottom: number) => ({
    paddingTop: top,
    paddingBottom: bottom + space.control,
  }),
  middle: {
    display: "flex",
    flexDirection: "column",
    flexGrow: 1,
    justifyContent: "center",
  },
  lifted: { paddingBottom: space.turn },
  intro: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: space.control,
    paddingBlock: space.empty,
  },
  mark: { paddingBottom: space.gutter },
  centered: { margin: 0, textAlign: "center" },
  actions: { display: "flex", flexDirection: "column", gap: space.control },
  notice: { margin: 0, paddingBottom: space.control, textAlign: "center" },
  recovery: { display: "flex", flexDirection: "column", gap: space.slot },
});
