import { router } from "expo-router";
import {
  Button,
  HStack,
  Image,
  Menu,
  Section,
  LabeledContent,
  SwipeActions,
  Text,
} from "@expo/ui/swift-ui";
import {
  accessibilityAddTraits,
  accessibilityHidden,
  accessibilityHint,
  font,
  foregroundStyle,
  lineLimit,
  menuIndicator,
  truncationMode,
  tint,
} from "@expo/ui/swift-ui/modifiers";
import { displayAddress } from "../computers/connection.ts";
import type { StatusCopy } from "../computers/host-status.ts";
import type { SavedHost } from "../computers/connection.ts";
import { confirmForget, openHost } from "../computers/host-actions.ts";
import { useHost, useHostStatus } from "../computers/host-context.tsx";
import { tileTints, useTheme } from "../ui/theme.ts";
import { firstSectionMargin } from "../ui/form-sheet.tsx";
import { HostStatusBadge } from "../ui/host-status-badge.tsx";
import { TileLabel } from "./setting-rows.tsx";

/**
 * Host actions are available on the Settings form. Forget always requires confirmation. Rename
 * is the active host's alone: the name is the host's, so only a connected one can take a new one.
 */
export function HostsSection() {
  const { host: active, hosts } = useHost();
  const { copy } = useHostStatus();

  return (
    <Section title="Hosts" modifiers={[firstSectionMargin]}>
      {hosts.map((host) => (
        <SwipeActions key={host.id}>
          <HostRow host={host} active={host.id === active.id ? copy : undefined} />
          <SwipeActions.Actions edge="trailing" allowsFullSwipe={false}>
            <Button
              // oxlint-disable-next-line jsx-a11y/aria-role -- a SwiftUI ButtonRole, not an ARIA role
              role="destructive"
              label="Forget"
              systemImage="trash"
              onPress={() => confirmForget(host)}
            />
            {host.id === active.id ? (
              <Button
                label="Rename"
                systemImage="pencil"
                onPress={() => router.push(`/hosts/${host.id}`)}
                modifiers={[tint(tileTints.gray)]}
              />
            ) : null}
          </SwipeActions.Actions>
        </SwipeActions>
      ))}
      <Menu
        label={<TileLabel title="Add Host" symbol="plus" tile="green" />}
        modifiers={[menuIndicator("visible")]}
      >
        <Button
          label="Paste Pairing Link"
          systemImage="doc.on.clipboard"
          onPress={() => router.push("/connect")}
        />
        <Button
          label="Scan Pairing Code"
          systemImage="qrcode.viewfinder"
          onPress={() => router.push("/scan")}
        />
      </Menu>
    </Section>
  );
}

function HostRow({ host, active }: { host: SavedHost; active?: StatusCopy }) {
  const theme = useTheme();

  return (
    <Button
      onPress={() => (active ? router.push("/connection?from=settings") : openHost(host))}
      modifiers={
        active
          ? [accessibilityAddTraits(["isSelected"]), accessibilityHint("Shows connection details")]
          : [accessibilityHint("Switches to this host")]
      }
    >
      <LabeledContent
        label={
          <TileLabel title={host.name} symbol="desktopcomputer" tile={active ? "blue" : "gray"} />
        }
      >
        {active ? (
          <HStack>
            <HostStatusBadge copy={active} />
            <Image
              systemName="info.circle"
              color={theme.link}
              modifiers={[accessibilityHidden()]}
            />
          </HStack>
        ) : (
          <Text
            modifiers={[
              font({ textStyle: "subheadline" }),
              foregroundStyle(theme.secondaryLabel),
              lineLimit(1),
              truncationMode("middle"),
            ]}
          >
            {displayAddress(host)}
          </Text>
        )}
      </LabeledContent>
    </Button>
  );
}
