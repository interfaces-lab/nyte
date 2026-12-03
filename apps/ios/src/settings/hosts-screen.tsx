import { router } from "expo-router";
import { useState } from "react";
import { Alert, ScrollView } from "react-native";
import { css, html } from "react-strict-dom";
import { forgetConfirm, forgetFooter } from "../computers/connect-copy.ts";
import { displayAddress } from "../computers/connection.ts";
import type { Connection } from "../computers/connection.ts";
import { useHost } from "../computers/host-context.tsx";
import { HostSheets, useScanStart } from "../computers/host-sheets.tsx";
import type { HostSheet } from "../computers/host-sheets.tsx";
import { useRegistryFolders } from "../composer/workspace-start.tsx";
import { Glyph } from "../ui/glyph.tsx";
import { SettingsGroup } from "../ui/group.tsx";
import { Loader } from "../ui/loader.tsx";
import { Accessory, Row } from "../ui/row.tsx";
import { glyphs, textStyles, textTones, useTheme } from "../ui/theme.ts";
import { HostState, useHostStatus } from "./host-status.tsx";

export function HostsScreen() {
  const theme = useTheme();
  const { client, connection, hosts, switchTo, disconnect } = useHost();
  const status = useHostStatus(client);
  const registry = useRegistryFolders();
  const [sheet, setSheet] = useState<HostSheet>();
  const scan = useScanStart(setSheet);
  const [forgetting, setForgetting] = useState(false);
  const [error, setError] = useState<string>();

  function choose(host: Connection) {
    if (host.url === connection.url) {
      setSheet({ kind: "edit", connection });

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
            setForgetting(false);
            setError("Couldn't remove the saved host. Try again.");
          });
        },
      },
    ]);
  }

  return (
    <>
      <ScrollView contentInsetAdjustmentBehavior="automatic">
        <SettingsGroup header="Hosts" lane="list">
          {hosts.map((host) => {
            const active = host.url === connection.url;

            return (
              <Row
                key={host.url}
                height="double"
                leading={
                  <Glyph
                    name="desktopcomputer"
                    tone={
                      active && status !== "connected" && status !== "checking"
                        ? "tertiaryLabel"
                        : "label"
                    }
                  />
                }
                title={host.name}
                subtitle={active ? <HostState status={status} /> : displayAddress(host)}
                accessory={active ? <Accessory kind="checked" /> : undefined}
                onPress={() => choose(host)}
              />
            );
          })}
          <Row
            leading={<Glyph name="plus" tone="link" />}
            title={<ActionTitle label="Add Host" tone="link" />}
            onPress={() => setSheet({ kind: "connect", initial: undefined })}
          />
          <Row
            leading={<Glyph name="qrcode" tone="link" />}
            title={<ActionTitle label="Scan Pairing Code" tone="link" />}
            last
            onPress={() => void scan()}
          />
        </SettingsGroup>
        <SettingsGroup lane="list" footer={forgetFooter(connection.name)} error={error}>
          {status === "connected" ? null : (
            <Row
              leading={<Glyph name="arrow.clockwise" tone="link" />}
              title={<ActionTitle label={`Reconnect to ${connection.name}`} tone="link" />}
              busy={status === "checking"}
              onPress={() => {
                client.retry();

                if (registry.kind !== "loading") registry.refresh();
              }}
            />
          )}
          <Row
            leading={<Glyph name="pencil" tone="link" />}
            title={<ActionTitle label={`Edit ${connection.name}`} tone="link" />}
            onPress={() => setSheet({ kind: "edit", connection })}
          />
          <Row
            leading={<Glyph name="trash" tone="errorInk" />}
            title={<ActionTitle label={`Forget ${connection.name}`} tone="error" />}
            accessory={
              forgetting ? <Loader size={glyphs.status} color={theme.errorInk} /> : undefined
            }
            busy={forgetting}
            last
            onPress={confirmForget}
          />
        </SettingsGroup>
      </ScrollView>
      <HostSheets sheet={sheet} onChange={setSheet} />
    </>
  );
}

function ActionTitle({ label, tone }: { label: string; tone: "link" | "error" }) {
  return (
    <html.span style={[textStyles.rowLabel, textTones[tone], styles.title]}>{label}</html.span>
  );
}

const styles = css.create({
  title: { textAlign: "start", lineClamp: 1 },
});
