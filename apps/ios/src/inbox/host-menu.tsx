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
import { useHost, useHostLive, useHostPresentation } from "../computers/host-context.tsx";
import { machineSymbol, statusCopy, statusShown } from "../computers/host-status.ts";
import { Glyph } from "../ui/glyph.tsx";
import { sizes, space, textStyles } from "../ui/theme.ts";
import type { InboxActions } from "./inbox-actions.ts";

const BAR_MARGINS = space.sheet * 2;
const BUTTON_GAP = space.gutter;

/**
 * The header's host chip: the host's kind of computer, guessed from the name the server last gave,
 * and its name, opening the host menu. A brief loss changes nothing here. The chip is React Native,
 * so the bar sizes its glass from the first layout. A SwiftUI menu with an empty label lies over it
 * to open the native menu, since a native bar item can't show a symbol and a title together.
 */
export function HostMenu({ actions, hasFilter }: { actions: InboxActions; hasFilter: boolean }) {
  const { host, hosts } = useHost();
  const machine = useHostPresentation((shown) => machineSymbol(shown.server));
  const live = useHostLive();
  const spoken = useHostPresentation((shown) =>
    statusShown(shown.status) ? `, ${statusCopy(shown.status, host.name).label}` : "",
  );
  const windowWidth = useWindowDimensions().width;
  const trailing = hasFilter ? sizes.target * 2 + BUTTON_GAP : sizes.target;
  const reserve = BAR_MARGINS + space.turn + trailing;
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
