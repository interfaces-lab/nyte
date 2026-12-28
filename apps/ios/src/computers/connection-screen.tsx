import { useSyncExternalStore } from "react";
import { setStringAsync } from "expo-clipboard";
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
import { useConnectionState } from "@nyte-ai/sdk/react";
import { replyAge } from "@nyte-ai/sdk/view";
import { firstSectionMargin } from "../ui/form-sheet.tsx";
import { space, useTheme } from "../ui/theme.ts";
import { HostStatusBadge } from "../ui/host-status-badge.tsx";
import { blockedFix } from "./connect-copy.ts";
import { describeError, displayAddress } from "./connection.ts";
import { GroupedSheet } from "./grouped-sheet.tsx";
import { openHost } from "./host-actions.ts";
import {
  adoptAnsweringServer,
  lastSeen,
  useHost,
  useHostPresentation,
  useHostStatus,
} from "./host-context.tsx";
import { DEVICE } from "../ui/device.ts";
import { useSecondClock } from "../ui/second-clock.ts";
import { toast } from "../ui/toast.tsx";
import { recoveries } from "./recoveries.ts";
import { describeRecovery } from "./recovery-log.ts";
import { signInToTailnet, tailnetSignInLabel } from "./tailnet-sign-in.ts";

export function ConnectionScreen({ fromSettings }: { fromSettings: boolean }) {
  const theme = useTheme();
  const open = fromSettings ? router.replace : router.push;
  const { connection, host, hosts, store } = useHost();
  const { status, copy } = useHostStatus();
  const fix = status.kind === "blocked" ? blockedFix(status.reason, host.name) : undefined;
  const state = useConnectionState(connection);
  const opened = useHostPresentation((shown) => shown.server !== undefined);
  const now = useSecondClock(state.kind === "away");
  const retryAt = useSyncExternalStore(connection.retry.subscribe, connection.retry.get);
  const seen = state.kind === "away" && opened ? state.since : lastSeen(store);
  const recovered = useSyncExternalStore(recoveries.subscribe, recoveries.get);
  const lastRecovery = recovered.findLast((each) => each.steps.open !== undefined);
  const others = hosts.filter((saved) => saved.id !== host.id);
  const signInTitle = tailnetSignInLabel(status);
  const pairAgain = status.kind === "blocked" && status.reason === "unpaired";
  const adopt = status.kind === "blocked" && status.reason === "other-server";

  return (
    <GroupedSheet title={host.name}>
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
        {state.kind === "open" ? (
          <LabeledContent label="Version">
            <Text modifiers={[textSelection(true), foregroundStyle(theme.secondaryLabel)]}>
              {state.server.version}
            </Text>
          </LabeledContent>
        ) : null}
        {state.kind === "open" && state.fit !== "fits" ? (
          <Text modifiers={[foregroundStyle(theme.secondaryLabel)]}>
            {state.fit === "update_client"
              ? `This version of Nyte is too old for ${host.name}. Update Nyte on this ${DEVICE}.`
              : `${host.name} runs a version of Nyte that’s too old for this ${DEVICE}. Update Nyte there.`}
          </Text>
        ) : null}
        {state.kind === "open" || seen === undefined ? null : (
          <LabeledContent label="Last seen">
            <Text modifiers={[monospacedDigit(), foregroundStyle(theme.secondaryLabel)]}>
              {lastSeenLabel(seen, now)}
            </Text>
          </LabeledContent>
        )}
        {state.kind === "away" ? (
          <LabeledContent label="Next try">
            <Text modifiers={[monospacedDigit(), foregroundStyle(theme.secondaryLabel)]}>
              {nextTryLabel(retryAt, now)}
            </Text>
          </LabeledContent>
        ) : null}
        {lastRecovery?.steps.open === undefined ? null : (
          <LabeledContent label="Last reconnect">
            <Text modifiers={[monospacedDigit(), foregroundStyle(theme.secondaryLabel)]}>
              {`${(lastRecovery.steps.open / 1000).toFixed(1)} s`}
            </Text>
          </LabeledContent>
        )}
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
        {adopt ? (
          <Button
            label="Use This Nyte"
            systemImage="arrow.triangle.2.circlepath"
            onPress={() =>
              void adoptAnsweringServer(host).catch((cause: unknown) =>
                toast.error(describeError(cause)),
              )
            }
          />
        ) : null}
        {recovered.length === 0 ? null : (
          <Button
            label="Copy Reconnect Log"
            systemImage="doc.on.doc"
            onPress={() => void setStringAsync(recovered.map(describeRecovery).join("\n"))}
          />
        )}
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
    </GroupedSheet>
  );
}

function lastSeenLabel(at: number, now: number): string {
  const ago = replyAge(at, now);

  return ago === "just now" ? "Just now" : ago;
}

function nextTryLabel(retryAt: number | undefined, now: number): string {
  const seconds = retryAt === undefined ? 0 : Math.ceil((retryAt - now) / 1000);

  return seconds > 0 ? `in ${String(seconds)}s` : "Now";
}
