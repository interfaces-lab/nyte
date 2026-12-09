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
import type { HostView } from "@nyte-ai/sdk";
import type { HostClient } from "@nyte-ai/sdk/client";
import { useHost } from "../computers/host-context.tsx";
import type { SavedHost } from "../computers/connection.ts";
import type { HostStatus, StatusCopy } from "../computers/host-status.ts";
import { Glyph } from "../ui/glyph.tsx";
import { PaneWidth } from "../ui/layout.tsx";
import { HostStatusBadge } from "../ui/status-line.tsx";
import { sizes, space, textStyles } from "../ui/theme.ts";
import type { InboxActions } from "./inbox-actions.ts";

const FALLBACK_MACHINE: SFSymbol = "desktopcomputer";

const BADGE_CORNER = -5;

const BAR_EDGES_AND_CLEARANCE = space.sheet * 2 + space.section + space.tight;

const SHARED_TRAILING_GROUP = sizes.target * 2 + space.sheet;

const SEPARATED_TRAILING_BUTTON = space.slot + sizes.target;

const TRAILING_RESERVE_WITH_SEARCH =
  BAR_EDGES_AND_CLEARANCE + SHARED_TRAILING_GROUP + SEPARATED_TRAILING_BUTTON;

const TRAILING_RESERVE_WITHOUT_SEARCH =
  BAR_EDGES_AND_CLEARANCE + sizes.target + SEPARATED_TRAILING_BUTTON;

const MAC_MODELS = [
  ["macbook", "laptopcomputer"],
  ["macmini", "macmini"],
  ["macstudio", "macstudio"],
  ["macpro", "macpro.gen3"],
  ["imac", "desktopcomputer"],
] as const satisfies readonly (readonly [string, SFSymbol])[];

/**
 * The header's host chip: the host's kind of computer, its name and its status badge, opening the
 * host menu. The chip is React Native, so the bar sizes its glass from the first layout. A
 * SwiftUI menu with an empty label lies over it to open the native menu, since a native bar item
 * can't show a symbol and a title together.
 */
export function HostMenu({
  status,
  copy,
  actions,
  hasSearchButton = true,
}: {
  status: HostStatus;
  copy: StatusCopy;
  actions: InboxActions;
  hasSearchButton?: boolean;
}) {
  const { client, host, hosts } = useHost();
  const windowWidth = useWindowDimensions().width;
  const pane = use(PaneWidth) ?? windowWidth;
  const reserve = hasSearchButton ? TRAILING_RESERVE_WITH_SEARCH : TRAILING_RESERVE_WITHOUT_SEARCH;
  const maxWidth = Math.max(sizes.target, Math.min(sizes.chipMaxWidth, pane - reserve));
  const machine = useMachineSymbol(host, client);
  const live = status.kind === "live" || status.kind === "syncing";
  const badgeAfterName = copy.shown && copy.badge === "progress";
  const badgeOnGlyph = copy.shown && copy.badge !== undefined && !badgeAfterName;
  const spoken = copy.shown ? `, ${copy.label}` : "";

  return (
    <html.div style={[styles.chip, styles.maxWidth(maxWidth)]}>
      <html.div style={styles.glyph} aria-hidden>
        <Glyph name={machine} size="status" tone={badgeOnGlyph ? "tertiaryLabel" : "label"} />
        {badgeOnGlyph ? (
          <html.div style={styles.corner}>
            <HostStatusBadge copy={copy} />
          </html.div>
        ) : null}
      </html.div>
      <html.span aria-hidden style={[textStyles.hostName, styles.name]}>
        {host.name}
      </html.span>
      {badgeAfterName ? (
        <HostStatusBadge copy={copy} />
      ) : (
        <Glyph name="chevron.down" size="chevron" tone="secondaryLabel" />
      )}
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
              <Button label="Try Again" systemImage="arrow.clockwise" onPress={actions.retry} />
            </Section>
          )}
          <Section title="Hosts">
            {hosts.map((saved) => (
              <HostChoice
                key={saved.id}
                saved={saved}
                active={saved.id === host.id}
                actions={actions}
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

function HostChoice({
  saved,
  active,
  actions,
}: {
  saved: SavedHost;
  active: boolean;
  actions: InboxActions;
}) {
  return (
    <Button
      label={saved.name}
      systemImage={active ? "checkmark" : undefined}
      onPress={() => {
        if (!active) actions.switchHost(saved);
      }}
    />
  );
}

function useMachineSymbol(host: SavedHost, client: HostClient): SFSymbol {
  const described = useQuery({
    queryKey: ["host-machine", host.id],
    staleTime: Infinity,
    queryFn: () => describeMachine(client),
  });

  return described.data ?? FALLBACK_MACHINE;
}

async function describeMachine(client: HostClient): Promise<SFSymbol> {
  for await (const view of client.watch()) return machineSymbol(view);

  throw new Error("The host closed before it described itself.");
}

function machineSymbol({ name, platform }: Pick<HostView, "name" | "platform">): SFSymbol {
  if (platform === "linux") return "server.rack";

  if (platform === "win32") return "pc";

  if (platform !== "darwin") return FALLBACK_MACHINE;
  const model = name.toLowerCase().replaceAll(/[^a-z]/g, "");

  return MAC_MODELS.find(([word]) => model.includes(word))?.[1] ?? FALLBACK_MACHINE;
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
  corner: { position: "absolute", top: BADGE_CORNER, right: BADGE_CORNER },
  name: { flexShrink: 1, minWidth: 0, lineClamp: 1 },
});
