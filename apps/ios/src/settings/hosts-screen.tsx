import { router } from "expo-router";
import {
  Button,
  Form,
  HStack,
  Image,
  Section,
  Spacer,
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
  frame,
  tint,
} from "@expo/ui/swift-ui/modifiers";
import { HOSTS_FOOTER } from "../computers/connect-copy.ts";
import { displayAddress } from "../computers/connection.ts";
import type { SavedHost } from "../computers/connection.ts";
import { confirmForget, openHost } from "../computers/host-actions.ts";
import { useHost } from "../computers/host-context.tsx";
import { sizes, space, tileTints, useTheme } from "../ui/theme.ts";
import { ActiveHostStatus } from "./host-status.tsx";
import { pageModifiers } from "./setting-rows.tsx";

/**
 * Settings › Hosts. Tapping another host switches to it, and tapping the active one shows its
 * connection. Each row swipes to Edit and Forget; Forget always asks first.
 */
export function HostsPage() {
  const theme = useTheme();
  const { host: active, hosts } = useHost();

  return (
    <Form modifiers={pageModifiers("Hosts", theme)}>
      <Section title="Hosts" footer={<Text>{HOSTS_FOOTER}</Text>}>
        {hosts.map((host) => (
          <SwipeActions key={host.id}>
            <HostRow host={host} active={host.id === active.id} />
            <SwipeActions.Actions edge="trailing" allowsFullSwipe={false}>
              <Button
                // oxlint-disable-next-line jsx-a11y/aria-role -- a SwiftUI ButtonRole, not an ARIA role
                role="destructive"
                label="Forget"
                systemImage="trash"
                onPress={() => confirmForget(host)}
              />
              <Button
                label="Edit"
                systemImage="pencil"
                onPress={() => router.push(`/hosts/${host.id}`)}
                modifiers={[tint(tileTints.gray)]}
              />
            </SwipeActions.Actions>
          </SwipeActions>
        ))}
      </Section>
      <Section>
        <Button label="Add Host" systemImage="plus" onPress={() => router.push("/connect")} />
        <Button
          label="Scan Pairing Code"
          systemImage="qrcode.viewfinder"
          onPress={() => router.push("/scan")}
        />
      </Section>
    </Form>
  );
}

function HostRow({ host, active }: { host: SavedHost; active: boolean }) {
  const theme = useTheme();

  return (
    <Button
      onPress={() => (active ? router.push("/connection") : openHost(host))}
      modifiers={[
        active
          ? accessibilityAddTraits(["isSelected"])
          : accessibilityHint("Switches to this host"),
      ]}
    >
      <HStack spacing={space.slot}>
        <Image
          systemName="desktopcomputer"
          color={theme.label}
          modifiers={[
            font({ textStyle: "title3" }),
            frame({ minWidth: sizes.glyphSlot }),
            accessibilityHidden(),
          ]}
        />
        <VStack alignment="leading">
          <Text modifiers={[foregroundStyle(theme.label)]}>{host.name}</Text>
          {active ? (
            <ActiveHostStatus subtitle />
          ) : (
            <Text
              modifiers={[font({ textStyle: "footnote" }), foregroundStyle(theme.secondaryLabel)]}
            >
              {displayAddress(host)}
            </Text>
          )}
        </VStack>
        <Spacer />
        {active ? (
          <Image
            systemName="checkmark"
            color={theme.link}
            modifiers={[font({ textStyle: "body", weight: "semibold" }), accessibilityHidden()]}
          />
        ) : null}
      </HStack>
    </Button>
  );
}
