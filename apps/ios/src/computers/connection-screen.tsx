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
import { formatTimeAgo } from "@nyte-ai/sdk/view";
import { FormSheet } from "../ui/form-sheet.tsx";
import { space, useTheme } from "../ui/theme.ts";
import type { Theme } from "../ui/theme.ts";
import { blockedFix } from "./connect-copy.ts";
import { displayAddress } from "./connection.ts";
import { openHost } from "./host-actions.ts";
import { lastSeen, useHost, useHostStatus } from "./host-context.tsx";
import type { StatusCopy } from "./host-status.ts";
import { useSecondClock } from "../ui/second-clock.ts";
import { signInToTailnet, tailnetSignInLabel } from "./tailnet-sign-in.ts";

/** Host diagnostics and setup, available from the host menu and Settings. */
export function ConnectionScreen({ fromSettings }: { fromSettings: boolean }) {
  const open = fromSettings ? router.replace : router.push;
  const { connection, host, hosts, store } = useHost();
  const { status, copy } = useHostStatus();
  const now = useSecondClock(status.kind === "away");
  const seen = lastSeen(store);
  const answering = status.kind === "live" || status.kind === "syncing";
  const others = hosts.filter((saved) => saved.id !== host.id);
  const signInTitle = tailnetSignInLabel(status);
  const pairAgain =
    status.kind === "blocked" && (status.reason === "unpaired" || status.reason === "other-server");

  return (
    <FormSheet title={host.name}>
      <StatusHeader copy={copy} />
      {status.kind === "blocked" ? <FixSection fix={blockedFix(status.reason, host.name)} /> : null}
      <Section>
        <LabeledContent label="Address">
          <Text>{displayAddress(host)}</Text>
        </LabeledContent>
        {answering || seen === undefined ? null : (
          <LabeledContent label="Last seen">
            <Text modifiers={[monospacedDigit()]}>{lastSeenLabel(seen, now)}</Text>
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

function lastSeenLabel(at: number, now: number): string {
  const ago = formatTimeAgo(at, Math.max(at, now));

  if (ago === "now") return "Just now";

  return /^\d/u.test(ago) ? `${ago} ago` : ago;
}

function nextTryLabel(retryAt: number, now: number): string {
  const seconds = Math.ceil((retryAt - now) / 1000);

  return seconds > 0 ? `in ${String(seconds)}s` : "Now";
}
