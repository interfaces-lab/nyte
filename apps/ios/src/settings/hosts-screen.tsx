import { router } from "expo-router";
import { useState } from "react";
import { AccessibilityInfo, Alert } from "react-native";
import {
  Button,
  Form,
  HStack,
  Image,
  ProgressView,
  Section,
  Spacer,
  Text,
  VStack,
} from "@expo/ui/swift-ui";
import {
  accessibilityAddTraits,
  accessibilityHidden,
  disabled,
  font,
  foregroundStyle,
} from "@expo/ui/swift-ui/modifiers";
import { forgetConfirm, forgetFooter } from "../computers/connect-copy.ts";
import { displayAddress } from "../computers/connection.ts";
import type { Connection } from "../computers/connection.ts";
import { useHost } from "../computers/host-context.tsx";
import { useScanStart } from "../computers/host-sheets.tsx";
import type { HostSheet } from "../computers/host-sheets.tsx";
import { useRegistryFolders } from "../composer/workspace-start.tsx";
import { useTheme } from "../ui/theme.ts";
import { HostStatusText, useHostStatus } from "./host-status.tsx";
import { pageModifiers } from "./setting-rows.tsx";

/** The saved hosts, and the active host's Reconnect, Edit and Forget. Its sheets open from Settings, outside the form. */
export function HostsPage({ onSheet }: { onSheet: (sheet: HostSheet) => void }) {
  const theme = useTheme();
  const { client, connection, hosts, switchTo, disconnect } = useHost();
  const status = useHostStatus(client);
  const registry = useRegistryFolders();
  const scan = useScanStart(onSheet);
  const [forgetting, setForgetting] = useState(false);
  const [error, setError] = useState<string>();

  function choose(host: Connection) {
    if (host.url === connection.url) {
      onSheet({ kind: "edit", connection });

      return;
    }

    router.dismissTo("/");
    void switchTo(host);
  }

  function confirmForget() {
    if (forgetting) return;

    const copy = forgetConfirm(connection.name);

    Alert.alert(copy.title, copy.body, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Forget",
        style: "destructive",
        onPress: () => {
          setForgetting(true);
          setError(undefined);
          void disconnect().catch(() => {
            const message = "Couldn't remove the saved host. Try again.";
            setForgetting(false);
            setError(message);
            AccessibilityInfo.announceForAccessibility(message);
          });
        },
      },
    ]);
  }

  return (
    <Form modifiers={pageModifiers("Hosts", theme)}>
      <Section title="Saved Hosts">
        {hosts.map((host) => {
          const active = host.url === connection.url;

          return (
            <Button
              key={host.url}
              onPress={() => choose(host)}
              modifiers={active ? [accessibilityAddTraits(["isSelected"])] : undefined}
            >
              <HStack>
                <VStack alignment="leading">
                  <Text modifiers={[foregroundStyle(theme.label)]}>{host.name}</Text>
                  {active ? (
                    <HostStatusText status={status} subtitle />
                  ) : (
                    <Text
                      modifiers={[
                        font({ textStyle: "subheadline" }),
                        foregroundStyle(theme.secondaryLabel),
                      ]}
                    >
                      {displayAddress(host)}
                    </Text>
                  )}
                </VStack>
                <Spacer />
                {active ? (
                  <Image
                    systemName="checkmark"
                    modifiers={[
                      font({ textStyle: "body", weight: "semibold" }),
                      foregroundStyle(theme.link),
                      accessibilityHidden(),
                    ]}
                  />
                ) : null}
              </HStack>
            </Button>
          );
        })}
        <Button
          label="Add Host"
          systemImage="plus"
          onPress={() => onSheet({ kind: "connect", initial: undefined })}
        />
        <Button label="Scan Pairing Code" systemImage="qrcode" onPress={() => void scan()} />
      </Section>
      <Section>
        {status === "connected" ? null : (
          <Button
            onPress={() => {
              client.retry();

              if (registry.kind !== "loading") registry.refresh();
            }}
            modifiers={[disabled(status === "checking")]}
          >
            <HStack>
              <Text>{`Reconnect to ${connection.name}`}</Text>
              <Spacer />
              {status === "checking" ? <ProgressView /> : null}
            </HStack>
          </Button>
        )}
        <Button
          label={`Edit ${connection.name}`}
          onPress={() => onSheet({ kind: "edit", connection })}
        />
      </Section>
      <Section
        footer={
          <VStack alignment="leading">
            {error === undefined ? null : (
              <Text modifiers={[foregroundStyle(theme.errorInk)]}>{error}</Text>
            )}
            <Text>{forgetFooter(connection.name)}</Text>
          </VStack>
        }
      >
        {/* oxlint-disable-next-line jsx-a11y/aria-role -- a SwiftUI ButtonRole, not an ARIA role */}
        <Button role="destructive" onPress={confirmForget} modifiers={[disabled(forgetting)]}>
          <HStack>
            <Text>{`Forget ${connection.name}`}</Text>
            <Spacer />
            {forgetting ? <ProgressView /> : null}
          </HStack>
        </Button>
      </Section>
    </Form>
  );
}
