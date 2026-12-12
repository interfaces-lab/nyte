import { use } from "react";
import { useQuery } from "@tanstack/react-query";
import { StyleSheet, useWindowDimensions } from "react-native";
import { css, html } from "react-strict-dom";
import { Host } from "@expo/ui";
import { Button, HStack, Menu, Section, Spacer } from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  buttonStyle,
  contentShape,
  frame,
  shapes,
} from "@expo/ui/swift-ui/modifiers";
import type { SFSymbol } from "expo-symbols";
import type { HostClient } from "@nyte-ai/sdk/client";
import { useHost } from "../computers/host-context.tsx";
import type { HostStatus, StatusCopy } from "../computers/host-status.ts";
import { Glyph } from "../ui/glyph.tsx";
import { PaneWidth } from "../ui/layout.tsx";
import { sizes, space, textStyles } from "../ui/theme.ts";
import type { InboxActions } from "./inbox-actions.ts";

const FALLBACK_MACHINE: SFSymbol = "desktopcomputer";

const BAR_MARGINS = space.sheet * 2;
const BUTTON_GAP = space.gutter;

const MAC_MODELS = [
  ["macbook", "laptopcomputer"],
  ["macmini", "macmini"],
  ["macstudio", "macstudio"],
  ["macpro", "macpro.gen3"],
  ["imac", "desktopcomputer"],
] as const satisfies readonly (readonly [string, SFSymbol])[];

/**
 * The header's host chip: the host's kind of computer, its name, opening the
 * host menu. The chip is React Native, so the bar sizes its glass from the first layout. A
 * SwiftUI menu with an empty label lies over it to open the native menu, since a native bar item
 * can't show a symbol and a title together.
 */
export function HostMenu({
  status,
  copy,
  actions,
  hasFilter,
}: {
  status: HostStatus;
  copy: StatusCopy;
  actions: InboxActions;
  hasFilter: boolean;
}) {
  const { client, host, hosts } = useHost();
  const windowWidth = useWindowDimensions().width;
  const pane = use(PaneWidth) ?? windowWidth;
  const trailing = hasFilter ? sizes.target * 2 + BUTTON_GAP : sizes.target;
  const reserve = BAR_MARGINS + space.turn + trailing;
  const maxWidth = Math.max(sizes.target, Math.min(sizes.chipMaxWidth, pane - reserve));
  const machine = useQuery({
    queryKey: ["host-machine", host.id],
    staleTime: Infinity,
    queryFn: () => machineSymbol(client),
  });
  const live = status.kind === "live" || status.kind === "syncing";
  const spoken = copy.shown ? `, ${copy.label}` : "";

  return (
    <html.div style={[styles.chip, styles.maxWidth(maxWidth)]}>
      <html.div style={styles.glyph} aria-hidden>
        <Glyph name={machine.data ?? FALLBACK_MACHINE} size="status" tone="label" />
      </html.div>
      <html.span aria-hidden style={[textStyles.hostName, styles.name]}>
        {host.name}
      </html.span>
      <Glyph name="chevron.down" size="chevron" tone="secondaryLabel" />
      <Host style={StyleSheet.absoluteFill}>
        <Menu
          label={
            <HStack
              modifiers={[
                frame({ maxWidth: Infinity, maxHeight: Infinity }),
                contentShape(shapes.rectangle()),
              ]}
            >
              <Spacer />
            </HStack>
          }
          modifiers={[
            buttonStyle("plain"),
            accessibilityLabel(`Host ${host.name}${spoken}, switch host`),
          ]}
        >
          {live ? null : (
            <Section>
              <Button label="Connection" systemImage="network" onPress={actions.openConnection} />
            </Section>
          )}
          <Section title="Hosts">
            {hosts.map((saved) => (
              <Button
                key={saved.id}
                label={saved.name}
                systemImage={saved.id === host.id ? "checkmark" : undefined}
                onPress={() => {
                  if (saved.id !== host.id) actions.switchHost(saved);
                }}
              />
            ))}
          </Section>
          <Section>
            <Button
              label="Scan Pairing Code"
              systemImage="qrcode.viewfinder"
              onPress={actions.scanPairingCode}
            />
            <Button label="Add Host by Address" systemImage="plus" onPress={actions.addHost} />
          </Section>
        </Menu>
      </Host>
    </html.div>
  );
}

async function machineSymbol(client: HostClient): Promise<SFSymbol> {
  for await (const { name, platform } of client.watch()) {
    if (platform === "linux") return "server.rack";
    if (platform === "win32") return "pc";
    if (platform !== "darwin") return FALLBACK_MACHINE;
    const model = name.toLowerCase().replaceAll(/[^a-z]/g, "");
    return MAC_MODELS.find(([word]) => model.includes(word))?.[1] ?? FALLBACK_MACHINE;
  }
  return FALLBACK_MACHINE;
}

const styles = css.create({
  chip: {
    position: "relative",
    boxSizing: "border-box",
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.control,
    height: sizes.target,
    paddingInlineStart: sizes.chipPadding,
    paddingInlineEnd: space.slot,
  },
  maxWidth: (width: number) => ({ maxWidth: width }),
  glyph: { position: "relative", flexShrink: 0 },
  name: { flexShrink: 1, minWidth: 0, lineClamp: 1 },
});
