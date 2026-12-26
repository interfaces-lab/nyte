import { router } from "expo-router";
import {
  Button,
  Image,
  Label,
  LabeledContent,
  Menu,
  Section,
  SwipeActions,
  Text,
  VStack,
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
import type { SavedHost } from "@nyte-ai/sdk/connect";
import { confirmForget, openHost } from "../computers/host-actions.ts";
import { useHost, useHostStatus } from "../computers/host-context.tsx";
import { cards, tileTints, useTheme } from "../ui/theme.ts";
import { TileIcon, TileLabel } from "./setting-rows.tsx";

export function HostsSection() {
  const { host: active, hosts } = useHost();
  const { copy } = useHostStatus();

  return (
    <Section title="Hosts">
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
        label={<TileLabel title="Add Host" symbol="plus" tile="green" tone="link" />}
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
  const warns = active?.glyph === "warning" || active?.glyph === "blocked";

  const label = (
    <Label icon={<TileIcon symbol="desktopcomputer" tile={active ? "blue" : "gray"} />}>
      <VStack alignment="leading" spacing={cards.headerGap}>
        <Text modifiers={[foregroundStyle(theme.label), lineLimit(1)]}>{host.name}</Text>
        <Text
          modifiers={[
            font({ textStyle: "subheadline" }),
            foregroundStyle(warns ? theme.errorInk : theme.secondaryLabel),
            lineLimit(1),
            truncationMode("middle"),
          ]}
        >
          {active?.label ?? displayAddress(host)}
        </Text>
      </VStack>
    </Label>
  );

  return (
    <Button
      onPress={() => (active ? router.push("/connection?from=settings") : openHost(host))}
      modifiers={
        active
          ? [accessibilityAddTraits(["isSelected"]), accessibilityHint("Shows connection details")]
          : [accessibilityHint("Switches to this host")]
      }
    >
      {active ? (
        <LabeledContent label={label}>
          <Image systemName="info.circle" color={theme.link} modifiers={[accessibilityHidden()]} />
        </LabeledContent>
      ) : (
        label
      )}
    </Button>
  );
}
