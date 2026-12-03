import Constants from "expo-constants";
import { router } from "expo-router";
import { Stack } from "expo-router/stack";
import { ScrollView } from "react-native";
import { useHost } from "../computers/host-context.tsx";
import { useRegistryFolders } from "../composer/workspace-start.tsx";
import { Glyph } from "../ui/glyph.tsx";
import { SettingsGroup, SettingsRow } from "../ui/group.tsx";
import { Accessory, Row } from "../ui/row.tsx";
import { useDefaultModel } from "./agent-defaults.ts";
import { HostState, statusLabels, useHostStatus } from "./host-status.tsx";
import { useAppearance, useTranscriptFont } from "./preferences.ts";
import { ChoiceRow } from "./setting-rows.tsx";

export function SettingsScreen() {
  const { client, connection } = useHost();
  const status = useHostStatus(client);
  const defaultModel = useDefaultModel();
  const registry = useRegistryFolders();
  const appearance = useAppearance();
  const transcriptFont = useTranscriptFont();
  const version = Constants.expoConfig?.version ?? "0.0.0";

  return (
    <>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button
          icon="xmark"
          accessibilityLabel="Close"
          onPress={() => router.back()}
        />
      </Stack.Toolbar>
      <ScrollView contentInsetAdjustmentBehavior="automatic" alwaysBounceVertical={false}>
        <SettingsGroup lane="list">
          <Row
            leading={<Glyph name="desktopcomputer" />}
            title={connection.name}
            meta={<HostState status={status} />}
            accessory={<Accessory kind="push" />}
            label={`${connection.name}, ${statusLabels[status]}`}
            href="/settings/hosts"
          />
          <SettingsRow
            label="New Agents"
            leading={<Glyph name="sparkles" />}
            value={defaultModel.label}
            accessory="push"
            href="/settings/agents"
          />
          <SettingsRow
            label="Projects"
            leading={<Glyph name="folder" />}
            value={registry.kind === "ready" ? String(registry.ready.length) : undefined}
            accessory="push"
            href="/settings/projects"
            last
          />
        </SettingsGroup>
        <SettingsGroup lane="list">
          <ChoiceRow label="Appearance" icon="circle.lefthalf.filled" setting={appearance} />
          <ChoiceRow label="Message font" icon="textformat.size" setting={transcriptFont} last />
        </SettingsGroup>
        <SettingsGroup lane="list">
          <SettingsRow
            label="Version"
            leading={<Glyph name="info.circle" />}
            value={version}
            last
          />
        </SettingsGroup>
      </ScrollView>
    </>
  );
}
