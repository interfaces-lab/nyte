import { useQuery } from "@tanstack/react-query";
import { StyleSheet, useWindowDimensions } from "react-native";
import { css, html } from "react-strict-dom";
import { Host } from "@expo/ui";
import { Button, HStack, Image, Menu, Section, Text } from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  buttonStyle,
  contentShape,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  padding,
  shapes,
} from "@expo/ui/swift-ui/modifiers";
import type { SFSymbol } from "expo-symbols";
import type { HostView } from "@nyte-ai/sdk";
import type { ClientConnection } from "@nyte-ai/sdk/client";
import type { Connection } from "../computers/connection.ts";
import { layout, textStyles, useTheme } from "../ui/theme.ts";

const COMPUTER: SFSymbol = "desktopcomputer";

const MAC_MODELS = [
  ["macbook", "laptopcomputer"],
  ["macmini", "macmini"],
  ["macstudio", "macstudio"],
  ["macpro", "macpro.gen3"],
  ["imac", "desktopcomputer"],
] as const satisfies readonly (readonly [string, SFSymbol])[];

const chipFont = { textStyle: "body", weight: "semibold" } as const;

/** Why the host chip warns: the phone is offline, or the host isn't answering. */
export type HostWarning = "offline" | "unreachable";

/**
 * The header's host chip: the host's kind of computer and name, opening the host menu. While the
 * Inbox isn't live, its glyph turns to a warning.
 *
 * The bar sizes its glass from the item's first Yoga layout, before SwiftUI has measured
 * anything, so the chip's width comes from a hidden React Native copy of the label. The
 * SwiftUI menu fills that box and draws the visible label.
 */
export function HostMenu({
  connection,
  hosts,
  client,
  warning,
  switchTo,
  onScan,
  onAdd,
  onForget,
}: {
  connection: Connection;
  hosts: readonly Connection[];
  client: ClientConnection | undefined;
  warning: HostWarning | undefined;
  switchTo: (host: Connection) => Promise<void>;
  onScan: () => void;
  onAdd: () => void;
  onForget?: () => void;
}) {
  const theme = useTheme();
  const machine = useHostSymbol(connection, client);
  const { fontScale } = useWindowDimensions();
  const glyphWidth = layout.slot * fontScale;
  const symbol = warning === undefined ? machine : WARNINGS[warning];
  const state =
    warning === "offline" ? ", offline" : warning === undefined ? "" : ", not connected";

  return (
    <html.div style={styles.chip}>
      <html.div style={styles.glyph(glyphWidth)} />
      <html.span aria-hidden style={[textStyles.button, styles.measure]}>
        {connection.name}
      </html.span>
      <Host style={StyleSheet.absoluteFill}>
        <Menu
          label={
            <HStack
              spacing={layout.glyphLabelGap}
              modifiers={[
                padding({ leading: layout.chipStart, trailing: layout.chipEnd }),
                frame({ maxWidth: Infinity, maxHeight: Infinity, alignment: "leading" }),
                contentShape(shapes.rectangle()),
              ]}
            >
              <Image
                systemName={symbol}
                modifiers={[
                  font(chipFont),
                  foregroundStyle(warning === undefined ? theme.label : theme.retrying),
                  frame({ width: glyphWidth }),
                ]}
              />
              <Text modifiers={[font(chipFont), foregroundStyle(theme.label), lineLimit(1)]}>
                {connection.name}
              </Text>
            </HStack>
          }
          modifiers={[
            buttonStyle("plain"),
            accessibilityLabel(`Host ${connection.name}${state}, switch host`),
          ]}
        >
          <Section title="Hosts">
            {hosts.map((host) => (
              <Button
                key={host.url}
                label={host.name}
                systemImage={host.url === connection.url ? "checkmark" : undefined}
                onPress={() => {
                  if (host.url !== connection.url) void switchTo(host);
                }}
              />
            ))}
          </Section>
          <Section>
            <Button label="Scan Pairing Code" systemImage="qrcode.viewfinder" onPress={onScan} />
            <Button label="Add Host" systemImage="plus" onPress={onAdd} />
          </Section>
          {onForget === undefined ? null : (
            <Section>
              <Button
                label="Forget This Host"
                systemImage="trash"
                // oxlint-disable-next-line jsx-a11y/aria-role -- a SwiftUI ButtonRole, not an ARIA role
                role="destructive"
                onPress={onForget}
              />
            </Section>
          )}
        </Menu>
      </Host>
    </html.div>
  );
}

const WARNINGS = {
  offline: "wifi.slash",
  unreachable: "exclamationmark.triangle.fill",
} as const satisfies Record<HostWarning, SFSymbol>;

function useHostSymbol(connection: Connection, client: ClientConnection | undefined): SFSymbol {
  const described = useQuery({
    queryKey: ["host-machine", connection.url],
    staleTime: Infinity,
    enabled: client !== undefined,
    queryFn: () => (client === undefined ? COMPUTER : describeMachine(client)),
  });

  return described.data ?? COMPUTER;
}

async function describeMachine(client: ClientConnection): Promise<SFSymbol> {
  for await (const view of client.watch()) return machineSymbol(view);

  throw new Error("The host closed before it described itself.");
}

function machineSymbol({ name, platform }: Pick<HostView, "name" | "platform">): SFSymbol {
  if (platform === "linux") return "server.rack";

  if (platform === "win32") return "pc";

  if (platform !== "darwin") return COMPUTER;
  const model = name.toLowerCase().replaceAll(/[^a-z]/g, "");

  return MAC_MODELS.find(([word]) => model.includes(word))?.[1] ?? COMPUTER;
}

const styles = css.create({
  chip: {
    position: "relative",
    boxSizing: "border-box",
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: layout.glyphLabelGap,
    height: layout.target,
    maxWidth: layout.chipMaxWidth,
    paddingInlineStart: layout.chipStart,
    paddingInlineEnd: layout.chipEnd,
  },
  glyph: (width: number) => ({ width, flexShrink: 0 }),
  measure: { flexShrink: 1, minWidth: 0, lineClamp: 1, opacity: 0 },
});
