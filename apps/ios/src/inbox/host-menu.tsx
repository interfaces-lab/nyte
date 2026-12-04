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
import type { HostClient } from "@nyte-ai/sdk/client";
import type { SavedHost } from "../computers/connection.ts";
import type { StatusGlyph } from "../computers/host-status.ts";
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

/**
 * The header's host chip: the host's kind of computer and name, opening the host menu. While the
 * host status warns, its glyph turns to the warning: no network, or a host that needs attention.
 *
 * The bar sizes its glass from the item's first Yoga layout, before SwiftUI has measured
 * anything, so the chip's width comes from a hidden React Native copy of the label. The
 * SwiftUI menu fills that box and draws the visible label.
 */
export function HostMenu({
  host,
  hosts,
  client,
  glyph,
  switchTo,
  onScan,
  onAdd,
}: {
  host: SavedHost;
  hosts: readonly SavedHost[];
  client: HostClient;
  /** The host status's glyph while it shows; a dial in progress keeps the computer glyph. */
  glyph: StatusGlyph | undefined;
  switchTo: (host: SavedHost) => Promise<void>;
  onScan: () => void;
  onAdd: () => void;
}) {
  const theme = useTheme();
  const machine = useHostSymbol(host, client);
  const { fontScale } = useWindowDimensions();
  const glyphWidth = layout.slot * fontScale;
  const warning = glyph === "offline" || glyph === "warning" ? glyph : undefined;
  const symbol = warning === undefined ? machine : WARNINGS[warning];
  const spoken = warning === undefined ? "" : SPOKEN[warning];

  return (
    <html.div style={styles.chip}>
      <html.div style={styles.glyph(glyphWidth)} />
      <html.span aria-hidden style={[textStyles.button, styles.measure]}>
        {host.name}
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
                {host.name}
              </Text>
            </HStack>
          }
          modifiers={[
            buttonStyle("plain"),
            accessibilityLabel(`Host ${host.name}${spoken}, switch host`),
          ]}
        >
          <Section title="Hosts">
            {hosts.map((saved) => (
              <Button
                key={saved.id}
                label={saved.name}
                systemImage={saved.id === host.id ? "checkmark" : undefined}
                onPress={() => {
                  if (saved.id !== host.id) void switchTo(saved);
                }}
              />
            ))}
          </Section>
          <Section>
            <Button label="Scan Pairing Code" systemImage="qrcode.viewfinder" onPress={onScan} />
            <Button label="Add Host" systemImage="plus" onPress={onAdd} />
          </Section>
        </Menu>
      </Host>
    </html.div>
  );
}

const WARNINGS = {
  offline: "wifi.slash",
  warning: "exclamationmark.triangle.fill",
} as const satisfies Record<"offline" | "warning", SFSymbol>;

const SPOKEN = { offline: ", offline", warning: ", not connected" } as const;

function useHostSymbol(host: SavedHost, client: HostClient): SFSymbol {
  const described = useQuery({
    queryKey: ["host-machine", host.id],
    staleTime: Infinity,
    queryFn: () => describeMachine(client),
  });

  return described.data ?? COMPUTER;
}

async function describeMachine(client: HostClient): Promise<SFSymbol> {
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
