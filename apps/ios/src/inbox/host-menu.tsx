import { StyleSheet, useWindowDimensions } from "react-native";
import { css, html } from "react-strict-dom";
import { Host } from "@expo/ui";
import { Button, HStack, Label, Menu, Section, Spacer, Text } from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  buttonStyle,
  contentShape,
  frame,
  shapes,
} from "@expo/ui/swift-ui/modifiers";
import { useHost, useHostPresentation, useHostStatus } from "../computers/host-context.tsx";
import { machineSymbol, statusShown } from "../computers/host-status.ts";
import { Glyph } from "../ui/glyph.tsx";
import { sizes, space, textStyles } from "../ui/theme.ts";
import type { InboxActions } from "./inbox-actions.ts";

const BAR_MARGINS = space.sheet * 2;

export function HostMenu({ actions }: { actions: InboxActions }) {
  const { host, hosts } = useHost();
  const machine = useHostPresentation((shown) => machineSymbol(shown.server));
  const { status, copy } = useHostStatus();
  const spoken = statusShown(status) ? `, ${copy.label}` : "";
  const windowWidth = useWindowDimensions().width;
  const reserve = BAR_MARGINS + space.turn + sizes.target;
  const maxWidth = Math.max(sizes.target, Math.min(sizes.chipMaxWidth, windowWidth - reserve));

  return (
    <html.div style={[styles.chip, styles.maxWidth(maxWidth)]}>
      <html.div style={styles.glyph} aria-hidden>
        <Glyph name={machine} size="status" tone="label" />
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
          <Section title="Hosts">
            {hosts.map((saved) =>
              saved.id === host.id ? (
                <Button key={saved.id}>
                  <Label title={saved.name} systemImage="checkmark" />
                  <Text>{copy.label}</Text>
                </Button>
              ) : (
                <Button
                  key={saved.id}
                  label={saved.name}
                  onPress={() => actions.switchHost(saved)}
                />
              ),
            )}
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
