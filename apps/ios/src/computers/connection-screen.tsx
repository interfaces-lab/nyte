import { router } from "expo-router";
import {
  Button,
  HStack,
  Image,
  LabeledContent,
  Label,
  Menu,
  ProgressView,
  Section,
  Text,
  VStack,
} from "@expo/ui/swift-ui";
import {
  font,
  foregroundStyle,
  listRowBackground,
  menuIndicator,
  monospacedDigit,
} from "@expo/ui/swift-ui/modifiers";
import type { SFSymbol } from "expo-symbols";
import { formatActivity } from "../inbox/sessions.ts";
import { inboxRecord } from "../store/records.ts";
import { FormSheet } from "../ui/form-sheet.tsx";
import { space, useTheme } from "../ui/theme.ts";
import type { Theme } from "../ui/theme.ts";
import { blockedFix } from "./connect-copy.ts";
import { displayAddress } from "./connection.ts";
import { openHost } from "./host-actions.ts";
import { useHost, useHostStatus } from "./host-context.tsx";
import type { HostStatus, StatusCopy } from "./host-status.ts";
import { useSecondClock } from "./second-clock.ts";
import { useTailnet } from "./tailnet.ts";
import { signInToTailnet, tailnetSignInLabel } from "./tailnet-sign-in.ts";

/**
 * The warning page: how the active host stands and what to do about it. The Inbox's and the chat's
 * status lines open it. Retry is offered unless the iPhone itself is offline, and a blocked host
 * also shows the step that unblocks it.
 */
export function ConnectionScreen() {
  const { client, host, hosts, store } = useHost();
  const { status, copy } = useHostStatus();
  const now = useSecondClock(status.kind === "away");
  const lastSeen = inboxRecord.read(store.records)?.savedAt;
  const answering = status.kind === "live" || status.kind === "syncing";
  const others = hosts.filter((saved) => saved.id !== host.id);
  const retryTitle = retryLabel(status);
  const route = useTailnet().route ?? "builtIn";
  const signInTitle = tailnetSignInLabel(status);

  return (
    <FormSheet title={host.name}>
      <StatusHeader copy={copy} />
      {status.kind === "blocked" ? (
        <FixSection fix={blockedFix(status.reason, host.name, route)} />
      ) : null}
      <Section>
        <LabeledContent label="Address">
          <Text>{displayAddress(host)}</Text>
        </LabeledContent>
        {answering || lastSeen === undefined ? null : (
          <LabeledContent label="Last seen">
            <Text modifiers={[monospacedDigit()]}>{lastSeenLabel(lastSeen, now)}</Text>
          </LabeledContent>
        )}
        {status.kind === "away" ? (
          <LabeledContent label="Next try">
            <Text modifiers={[monospacedDigit()]}>{nextTryLabel(status.retryAt, now)}</Text>
          </LabeledContent>
        ) : null}
      </Section>
      <Section>
        {signInTitle === undefined ? null : (
          <Button
            label={signInTitle}
            systemImage="person.badge.key"
            onPress={() => void signInToTailnet(() => client.retry())}
          />
        )}
        {retryTitle === undefined || signInTitle !== undefined ? null : (
          <Button label={retryTitle} systemImage="arrow.clockwise" onPress={() => client.retry()} />
        )}
        <Button
          label="Edit Host"
          systemImage="pencil"
          onPress={() => router.push(`/hosts/${host.id}`)}
        />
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
            <Button label="Add Host" systemImage="plus" onPress={() => router.push("/connect")} />
            <Button
              label="Scan Pairing Code"
              systemImage="qrcode.viewfinder"
              onPress={() => router.push("/scan")}
            />
          </Section>
        </Menu>
      </Section>
    </FormSheet>
  );
}

function StatusHeader({ copy }: { copy: StatusCopy }) {
  const theme = useTheme();
  const glyph = statusGlyph(copy, theme);

  return (
    <Section modifiers={[listRowBackground("clear")]}>
      <VStack alignment="leading" spacing={space.tight}>
        <HStack spacing={space.control}>
          {glyph === undefined ? (
            <ProgressView />
          ) : (
            <Image systemName={glyph.symbol} color={glyph.color} />
          )}
          <Text modifiers={[font({ textStyle: "headline" })]}>{copy.headline}</Text>
        </HStack>
        {copy.detail === undefined ? null : (
          <Text modifiers={[foregroundStyle(theme.secondaryLabel)]}>{copy.detail}</Text>
        )}
      </VStack>
    </Section>
  );
}

function FixSection({ fix }: { fix: ReturnType<typeof blockedFix> }) {
  const theme = useTheme();

  return (
    <Section title="To fix">
      <HStack spacing={space.slot} alignment="top">
        <Image systemName={fix.symbol} color={theme.label} />
        <VStack alignment="leading" spacing={space.tight}>
          <Text modifiers={[font({ textStyle: "body", weight: "medium" })]}>{fix.title}</Text>
          <Text modifiers={[foregroundStyle(theme.secondaryLabel)]}>{fix.body}</Text>
        </VStack>
      </HStack>
    </Section>
  );
}

function statusGlyph(
  copy: StatusCopy,
  theme: Theme,
): { readonly symbol: SFSymbol; readonly color: string } | undefined {
  switch (copy.glyph) {
    case "progress":
      return undefined;
    case "offline":
      return { symbol: "wifi.slash", color: theme.secondaryLabel };
    case "warning":
      return { symbol: "exclamationmark.triangle.fill", color: theme.warningInk };
    case "blocked":
      return { symbol: "exclamationmark.circle.fill", color: theme.errorInk };
    case undefined:
      return { symbol: "checkmark.circle.fill", color: theme.successInk };
    default: {
      const exhaustive: never = copy.glyph;

      return exhaustive;
    }
  }
}

function retryLabel(status: HostStatus): string | undefined {
  switch (status.kind) {
    case "live":
    case "syncing":
    case "offline":
      return undefined;
    case "blocked":
      return "Try Again";
    case "connecting":
    case "away":
      return "Retry Now";
    default: {
      const exhaustive: never = status;

      return exhaustive;
    }
  }
}

function lastSeenLabel(at: number, now: number): string {
  const ago = formatActivity(at, now);

  if (ago === "Now") return "Just now";

  return /^\d/u.test(ago) ? `${ago} ago` : ago;
}

function nextTryLabel(retryAt: number, now: number): string {
  const seconds = Math.ceil((retryAt - now) / 1000);

  return seconds > 0 ? `in ${String(seconds)}s` : "Now";
}
