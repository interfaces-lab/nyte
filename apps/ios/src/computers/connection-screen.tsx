import { useSyncExternalStore } from "react";
import { router } from "expo-router";
import {
  Button,
  HStack,
  Image,
  LabeledContent,
  Label,
  Menu,
  Section,
  Text,
  VStack,
} from "@expo/ui/swift-ui";
import {
  font,
  foregroundStyle,
  textSelection,
  menuIndicator,
  monospacedDigit,
} from "@expo/ui/swift-ui/modifiers";
import { formatTimeAgo } from "@nyte-ai/sdk/view";
import { FormSheet, firstSectionMargin } from "../ui/form-sheet.tsx";
import { space, useTheme } from "../ui/theme.ts";
import { HostStatusBadge } from "../ui/host-status-badge.tsx";
import { blockedFix } from "./connect-copy.ts";
import { displayAddress } from "./connection.ts";
import { openHost } from "./host-actions.ts";
import { lastSeen, useHost, useHostStatus } from "./host-context.tsx";
import { useSecondClock } from "../ui/second-clock.ts";
import { signInToTailnet, tailnetSignInLabel } from "./tailnet-sign-in.ts";

/** Host diagnostics and setup, available from the host menu and Settings. */
export function ConnectionScreen({ fromSettings }: { fromSettings: boolean }) {
  const theme = useTheme();
  const open = fromSettings ? router.replace : router.push;
  const { connection, host, hosts, store } = useHost();
  const { status, copy } = useHostStatus();
  const fix = status.kind === "blocked" ? blockedFix(status.reason, host.name) : undefined;
  const now = useSecondClock(status.kind === "away");
  const retryAt = useSyncExternalStore(connection.retry.subscribe, connection.retry.get);
  const seen = lastSeen(store);
  const answering = status.kind === "live" || status.kind === "syncing";
  const others = hosts.filter((saved) => saved.id !== host.id);
  const signInTitle = tailnetSignInLabel(status);
  const pairAgain =
    status.kind === "blocked" && (status.reason === "unpaired" || status.reason === "other-server");

  return (
    <FormSheet title={host.name}>
      <Section
        modifiers={[firstSectionMargin]}
        footer={
          copy.detail ? (
            <Text modifiers={[foregroundStyle(theme.secondaryLabel)]}>{copy.detail}</Text>
          ) : undefined
        }
      >
        <LabeledContent label="Status">
          <HostStatusBadge copy={copy} />
        </LabeledContent>
        <LabeledContent label="Address">
          <Text modifiers={[textSelection(true), foregroundStyle(theme.secondaryLabel)]}>
            {displayAddress(host)}
          </Text>
        </LabeledContent>
        {answering || seen === undefined ? null : (
          <LabeledContent label="Last seen">
            <Text modifiers={[monospacedDigit()]}>{lastSeenLabel(seen, now)}</Text>
          </LabeledContent>
        )}
        {status.kind === "away" ? (
          <LabeledContent label="Next try">
            <Text modifiers={[monospacedDigit()]}>{nextTryLabel(retryAt, now)}</Text>
          </LabeledContent>
        ) : null}
      </Section>
      <Section>
        {fix ? (
          <HStack spacing={space.slot} alignment="top">
            <Image systemName={fix.symbol} color={theme.label} />
            <VStack alignment="leading" spacing={space.tight}>
              <Text modifiers={[font({ textStyle: "body", weight: "medium" })]}>{fix.title}</Text>
              <Text modifiers={[foregroundStyle(theme.secondaryLabel)]}>{fix.body}</Text>
            </VStack>
          </HStack>
        ) : null}
        {signInTitle === undefined ? null : (
          <Button
            label={signInTitle}
            systemImage="person.badge.key"
            onPress={() => void signInToTailnet(() => connection.wake())}
          />
        )}
        {pairAgain ? (
          <Button
            label="Pair Again"
            systemImage="qrcode.viewfinder"
            onPress={() => open("/scan")}
          />
        ) : null}
        <Button label="Rename" systemImage="pencil" onPress={() => open(`/hosts/${host.id}`)} />
        <Menu
          label={<Label title="Switch Host" systemImage="arrow.left.arrow.right" />}
          modifiers={[menuIndicator("visible")]}
        >
          {others.map((saved) => (
            <Button
              key={saved.id}
              label={saved.name}
              systemImage="desktopcomputer"
              onPress={() => openHost(saved)}
            />
          ))}
          <Section>
            <Button
              label="Paste Pairing Link"
              systemImage="doc.on.clipboard"
              onPress={() => open("/connect")}
            />
            <Button
              label="Scan Pairing Code"
              systemImage="qrcode.viewfinder"
              onPress={() => open("/scan")}
            />
          </Section>
        </Menu>
      </Section>
    </FormSheet>
  );
}

function lastSeenLabel(at: number, now: number): string {
  const ago = formatTimeAgo(at, Math.max(at, now));

  if (ago === "now") return "Just now";

  return /^\d/u.test(ago) ? `${ago} ago` : ago;
}

function nextTryLabel(retryAt: number | undefined, now: number): string {
  const seconds = retryAt === undefined ? 0 : Math.ceil((retryAt - now) / 1000);

  return seconds > 0 ? `in ${String(seconds)}s` : "Now";
}
