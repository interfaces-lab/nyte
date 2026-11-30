import Constants from "expo-constants";
import { router } from "expo-router";
import { Stack } from "expo-router/stack";
import { useState } from "react";
import { ActionSheetIOS, Alert, ScrollView } from "react-native";
import { SymbolView } from "expo-symbols";
import { css, html } from "react-strict-dom";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useHost } from "../computers/host-context.tsx";
import { HostSheets, useScanStart } from "../computers/host-sheets.tsx";
import type { HostSheet } from "../computers/host-sheets.tsx";
import { displayAddress } from "../computers/connection.ts";
import type { Connection } from "../computers/connection.ts";
import { useLink } from "../computers/live.ts";
import { workspaceName, workspacePath } from "../composer/workspace-menu.ts";
import { useRegistryFolders } from "../composer/workspace-start.tsx";
import { ModelPickerSheet } from "../composer/model-selector.tsx";
import { useModelCatalog } from "../composer/remote-models.ts";
import {
  supportedThinkingLevel,
  THINKING_LABELS,
  thinkingLevelsFor,
} from "../composer/thinking.ts";
import { findDefaultModel, useAgentDefaults } from "./agent-defaults.ts";
import { Group, GroupRow } from "../ui/group.tsx";
import { IconTile } from "../ui/icon-tile.tsx";
import { SectionHeader } from "../ui/section-header.tsx";
import { ChoiceRow } from "./setting-rows.tsx";
import { useAppearance, useDelivery, useTranscriptFont } from "./preferences.ts";
import { controls, list, spacing, textStyles, tokens, useTheme } from "../ui/theme.ts";

type HostStatus = "checking" | "connected" | "unreachable" | "refused";

const statusLabels: Record<HostStatus, string> = {
  checking: "Checking…",
  connected: "Connected",
  refused: "Not accepted",
  unreachable: "Unreachable",
};

export function SettingsScreen() {
  const theme = useTheme();
  const { client, connection, hosts, scope, switchTo, disconnect } = useHost();
  const [picking, setPicking] = useState(false);
  const defaults = useAgentDefaults(scope);
  const delivery = useDelivery();
  const { catalog } = useModelCatalog(client);

  const defaultModel =
    catalog.kind === "ready"
      ? findDefaultModel(catalog.models, catalog.defaultModel, defaults.model)
      : undefined;

  const thinking = supportedThinkingLevel(defaultModel, defaults.thinking);
  const thinkingStops = thinkingLevelsFor(defaultModel);
  const [sheet, setSheet] = useState<HostSheet>();
  const scan = useScanStart(setSheet);
  const insets = useSafeAreaInsets();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const appearance = useAppearance();
  const transcriptFont = useTranscriptFont();

  const link = useLink(client);
  const registry = useRegistryFolders();

  const version = Constants.expoConfig?.version ?? "0.0.0";

  const status: HostStatus =
    link.kind === "connecting" || link.kind === "away"
      ? "checking"
      : link.kind === "refused" && link.reason === "auth"
        ? "refused"
        : link.kind === "refused" || link.kind === "closed"
          ? "unreachable"
          : "connected";

  const statusColor =
    status === "checking" ? theme.muted : status === "connected" ? theme.success : theme.danger;

  function confirmForget() {
    if (busy) return;
    Alert.alert(`Forget ${connection.name}?`, "To use it again, pair this iPhone with it again.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Forget",
        style: "destructive",
        onPress: () => {
          setBusy(true);
          setError(undefined);
          void disconnect().catch(() => {
            setBusy(false);
            setError("Couldn't remove the saved host. Try again.");
          });
        },
      },
    ]);
  }

  function choose(host: Connection) {
    if (host.url === connection.url) {
      setSheet({ kind: "edit", connection });

      return;
    }

    router.back();
    void switchTo(host);
  }

  const workspaceList = registry.kind === "ready" ? registry.ready : undefined;

  return (
    <ScrollView
      style={{ flex: 1 }}
      contentContainerStyle={{
        flexGrow: 1,
        paddingTop: spacing.sm,
        paddingBottom: insets.bottom + spacing.lg,
      }}
      contentInsetAdjustmentBehavior="automatic"
    >
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button
          icon="xmark"
          accessibilityLabel="Close"
          onPress={() => router.back()}
        />
      </Stack.Toolbar>
      <HostSheets sheet={sheet} onChange={setSheet} />
      <SectionHeader label="Hosts" first />
      <Group>
        {hosts.map((host) => {
          const active = host.url === connection.url;

          return (
            <GroupRow key={host.url} onClick={() => choose(host)}>
              <IconTile name="desktopcomputer" color={active ? theme.foreground : theme.muted} />
              <html.div style={styles.rowText}>
                <html.span style={textStyles.body}>{host.name}</html.span>
                <html.div style={styles.metadata}>
                  <html.span style={textStyles.caption}>{displayAddress(host)}</html.span>
                  {active ? (
                    <html.div style={styles.status} aria-live="polite">
                      <html.div style={styles.statusDot(statusColor)} />
                      <html.span style={textStyles.caption}>{statusLabels[status]}</html.span>
                    </html.div>
                  ) : null}
                </html.div>
              </html.div>
              <SymbolView
                name={active ? "checkmark" : "arrow.left.arrow.right"}
                size={controls.iconSm}
                weight="semibold"
                tintColor={active ? theme.accent : theme.interactiveTertiary}
              />
            </GroupRow>
          );
        })}
        <GroupRow onClick={() => void scan()}>
          <IconTile name="qrcode.viewfinder" color={theme.accent} />
          <html.span style={[textStyles.body, styles.accent]}>Scan Pairing Code</html.span>
        </GroupRow>
        <GroupRow onClick={() => setSheet({ kind: "connect", initial: undefined, now: false })}>
          <IconTile name="plus.circle.fill" color={theme.accent} />
          <html.span style={[textStyles.body, styles.accent]}>Add Host by Address</html.span>
        </GroupRow>
        <GroupRow
          busy={status === "checking"}
          onClick={() => {
            client.retry();

            if (registry.kind !== "loading") registry.refresh();
          }}
        >
          <IconTile name="arrow.clockwise.circle.fill" />
          <html.span style={textStyles.body}>{`Reconnect to ${connection.name}`}</html.span>
        </GroupRow>
      </Group>
      {error !== undefined && (
        <html.p role="alert" style={[textStyles.error, styles.error]}>
          {error}
        </html.p>
      )}
      <SectionHeader label={`New agents on ${connection.name}`} />
      <Group>
        <GroupRow onClick={() => setPicking(true)}>
          <IconTile name="cpu.fill" />
          <html.span style={[textStyles.body, styles.grow]}>Model</html.span>
          <html.span style={[textStyles.secondary, styles.value]}>
            {defaultModel?.name ?? (catalog.kind === "loading" ? "Loading…" : "Host default")}
          </html.span>
          <SymbolView
            name="chevron.right"
            size={controls.iconXs}
            weight="semibold"
            tintColor={theme.interactiveTertiary}
          />
        </GroupRow>
        <GroupRow
          disabled={thinkingStops.length < 2}
          onClick={() =>
            ActionSheetIOS.showActionSheetWithOptions(
              {
                title: "Thinking",
                options: [...thinkingStops.map((level) => THINKING_LABELS[level]), "Cancel"],
                cancelButtonIndex: thinkingStops.length,
              },
              (index) => {
                const level = thinkingStops[index];

                if (level !== undefined) defaults.chooseThinking(defaultModel, level);
              },
            )
          }
        >
          <IconTile name="brain.fill" />
          <html.span style={[textStyles.body, styles.grow]}>Thinking</html.span>
          <html.span style={[textStyles.secondary, styles.value]}>
            {THINKING_LABELS[thinking]}
          </html.span>
          <SymbolView
            name="chevron.up.chevron.down"
            size={controls.iconXs}
            tintColor={theme.muted}
          />
        </GroupRow>
      </Group>
      <ModelPickerSheet
        client={client}
        open={picking}
        onClose={() => setPicking(false)}
        selectedModel={defaultModel?.ref}
        selectingModel={false}
        modelError={undefined}
        onSelect={async (choice) => {
          defaults.chooseModel(choice);
          setPicking(false);

          return true;
        }}
      />
      <SectionHeader label="Composer" />
      <Group>
        <ChoiceRow label="While an agent works" icon="arrowshape.turn.up.right.fill" setting={delivery} />
      </Group>
      <html.p style={[textStyles.caption, styles.footnote]}>
        {delivery.value === "steer"
          ? "A message you send while the agent works changes its current response."
          : "A message you send while the agent works waits until it finishes."}
      </html.p>
      <SectionHeader label="Display" />
      <Group>
        <ChoiceRow label="Appearance" icon="circle.lefthalf.filled" setting={appearance} />
        <ChoiceRow label="Message font" icon="textformat.size" setting={transcriptFont} />
      </Group>
      {workspaceList !== undefined && workspaceList.length > 0 ? (
        <>
          <SectionHeader label={`Projects on ${connection.name}`} />
          <Group>
            {workspaceList.map((workspace) => (
              <GroupRow key={workspace.id}>
                <IconTile name="folder.fill" />
                <html.div style={styles.rowText}>
                  <html.span style={textStyles.body}>{workspaceName(workspace)}</html.span>
                  <html.span style={[textStyles.caption, styles.path]}>
                    {workspacePath(workspace)}
                  </html.span>
                </html.div>
              </GroupRow>
            ))}
          </Group>
        </>
      ) : null}
      <html.div style={styles.forget}>
        <Group>
          <GroupRow busy={busy} align="center" onClick={confirmForget}>
            <html.span style={[textStyles.body, styles.danger]}>
              {busy ? "Forgetting…" : `Forget ${connection.name}`}
            </html.span>
          </GroupRow>
        </Group>
      </html.div>
      <html.div style={styles.colophon}>
        <html.span style={textStyles.caption}>Nyte {version}</html.span>
      </html.div>
    </ScrollView>
  );
}

const styles = css.create({
  rowText: {
    display: "flex",
    flexDirection: "column",
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
    alignItems: "flex-start",
    gap: 2,
  },
  path: { textAlign: "start" },
  metadata: {
    display: "flex",
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: spacing.sm,
  },
  status: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    flexShrink: 0,
    gap: spacing.xs,
  },
  statusDot: (color: string) => ({
    width: controls.statusDot,
    height: controls.statusDot,
    borderRadius: controls.statusDot / 2,
    backgroundColor: color,
  }),
  accent: { color: tokens.accent },
  grow: { flexGrow: 1, textAlign: "start" },
  value: { color: tokens.muted },
  footnote: {
    margin: 0,
    paddingTop: spacing.sm,
    paddingInline: list.groupMargin + list.groupInset,
  },
  danger: { color: tokens.danger },
  error: { paddingInline: list.gutter },
  forget: { marginBlockStart: list.sectionGap },
  colophon: {
    display: "flex",
    alignItems: "center",
    paddingBlock: spacing.xl,
  },
});
