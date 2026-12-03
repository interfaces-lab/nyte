import Constants from "expo-constants";
import { router } from "expo-router";
import { useState } from "react";
import {
  Button,
  Form,
  Host,
  LabeledContent,
  NavigationDestination,
  NavigationLink,
  NavigationStack,
  Section,
  Text,
  Toolbar,
  ToolbarItem,
} from "@expo/ui/swift-ui";
import { badge } from "@expo/ui/swift-ui/modifiers";
import { useHost } from "../computers/host-context.tsx";
import { HostSheets } from "../computers/host-sheets.tsx";
import type { HostSheet } from "../computers/host-sheets.tsx";
import { useRegistryFolders } from "../composer/workspace-start.tsx";
import { useTheme } from "../ui/theme.ts";
import { useDefaultModel } from "./agent-defaults.ts";
import { AgentDefaultsPage, DefaultModelPicker } from "./agent-defaults-screen.tsx";
import { HostStatusText, useHostStatus } from "./host-status.tsx";
import { HostsPage } from "./hosts-screen.tsx";
import { useAppearance, useTranscriptFont } from "./preferences.ts";
import { ProjectsPage } from "./projects-screen.tsx";
import { ChoicePicker, pageModifiers, TileLabel } from "./setting-rows.tsx";

const fill = { flex: 1 } as const;

/** Settings as one SwiftUI navigation stack inside the sheet. The sheets its pages open are React Native, so they mount here, beside the stack. */
export function SettingsScreen() {
  const theme = useTheme();
  const { client, connection } = useHost();
  const status = useHostStatus(client);
  const defaultModel = useDefaultModel();
  const registry = useRegistryFolders();
  const appearance = useAppearance();
  const transcriptFont = useTranscriptFont();
  const [hostSheet, setHostSheet] = useState<HostSheet>();
  const [pickingModel, setPickingModel] = useState(false);
  const version = Constants.expoConfig?.version ?? "0.0.0";

  return (
    <>
      <Host style={fill}>
        <NavigationStack>
          <Toolbar>
            <Form modifiers={pageModifiers("Settings", theme)}>
              <Section>
                <NavigationLink value="hosts">
                  <LabeledContent
                    label={
                      <TileLabel title={connection.name} symbol="desktopcomputer" tile="blue" />
                    }
                  >
                    <HostStatusText status={status} />
                  </LabeledContent>
                </NavigationLink>
                <NavigationLink value="agents">
                  <LabeledContent
                    label={<TileLabel title="New Agents" symbol="sparkles" tile="purple" />}
                  >
                    <Text>{defaultModel.label}</Text>
                  </LabeledContent>
                </NavigationLink>
                <NavigationLink
                  value="projects"
                  modifiers={[
                    badge(registry.kind === "ready" ? String(registry.ready.length) : undefined),
                  ]}
                >
                  <TileLabel title="Projects" symbol="folder.fill" tile="teal" />
                </NavigationLink>
              </Section>
              <Section>
                <ChoicePicker
                  label={
                    <TileLabel title="Appearance" symbol="circle.lefthalf.filled" tile="indigo" />
                  }
                  setting={appearance}
                />
                <ChoicePicker
                  label={<TileLabel title="Message Font" symbol="textformat" tile="orange" />}
                  setting={transcriptFont}
                />
              </Section>
              <Section>
                <LabeledContent label={<TileLabel title="Version" symbol="info" tile="gray" />}>
                  <Text>{version}</Text>
                </LabeledContent>
              </Section>
            </Form>
            <Toolbar.Content>
              <ToolbarItem placement="topBarTrailing">
                {/* oxlint-disable-next-line jsx-a11y/aria-role -- a SwiftUI ButtonRole, not an ARIA role */}
                <Button role="close" onPress={() => router.back()} />
              </ToolbarItem>
            </Toolbar.Content>
          </Toolbar>
          <NavigationDestination value="hosts">
            <HostsPage onSheet={setHostSheet} />
          </NavigationDestination>
          <NavigationDestination value="agents">
            <AgentDefaultsPage onPickModel={() => setPickingModel(true)} />
          </NavigationDestination>
          <NavigationDestination value="projects">
            <ProjectsPage />
          </NavigationDestination>
        </NavigationStack>
      </Host>
      <HostSheets sheet={hostSheet} onChange={setHostSheet} />
      <DefaultModelPicker open={pickingModel} onClose={() => setPickingModel(false)} />
    </>
  );
}
