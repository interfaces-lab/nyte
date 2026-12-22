import { HStack, ProgressView, Section, Spacer, Text, VStack } from "@expo/ui/swift-ui";
import {
  accessibilityElement,
  accessibilityLabel,
  accessibilityValue,
  font,
  foregroundStyle,
  monospacedDigit,
  padding,
  tint,
} from "@expo/ui/swift-ui/modifiers";
import { planLimits } from "@nyte-ai/sdk/view";
import type { AccountLimits, LimitMeter } from "@nyte-ai/sdk/view";
import { useServerFeeds } from "../inbox/server-feeds.tsx";
import { firstSectionMargin } from "../ui/form-sheet.tsx";
import { useClockValue } from "../ui/second-clock.ts";
import { space, useTheme } from "../ui/theme.ts";

const MINUTE = 60_000;
const NEAR = 70;
const NEARLY_OUT = 90;

export function useSubscriptions(): readonly AccountLimits[] {
  const { models } = useServerFeeds();
  const now = useClockValue(models.status === "ready", (time) => time - (time % MINUTE));

  if (models.status !== "ready") return [];

  return models.data.providers
    .map((provider) => planLimits(provider, now))
    .filter((account) => account !== null);
}

export function SubscriptionSections({ accounts }: { accounts: readonly AccountLimits[] }) {
  return accounts.map((account, index) => (
    <Section
      key={account.key}
      title={account.account === undefined ? account.name : `${account.name} · ${account.account}`}
      modifiers={index === 0 ? [firstSectionMargin] : []}
    >
      {account.message === undefined ? (
        account.meters.map((meter) => <LimitRow key={meter.key} meter={meter} />)
      ) : (
        <Text>{account.message}</Text>
      )}
    </Section>
  ));
}

function LimitRow({ meter }: { meter: LimitMeter }) {
  const theme = useTheme();
  const ink =
    meter.used >= NEARLY_OUT ? theme.errorInk : meter.used >= NEAR ? theme.warningInk : undefined;
  const reset = meter.resetsIn === "" ? meter.resetsAt : `Resets in ${meter.resetsIn}`;

  return (
    <VStack
      alignment="leading"
      spacing={space.glyphLabel}
      modifiers={[
        padding({ vertical: space.tight }),
        accessibilityElement("ignore"),
        accessibilityLabel(meter.label),
        accessibilityValue(`${String(meter.used)}% used. ${meter.resetsAt}`),
      ]}
    >
      <HStack>
        <Text modifiers={[foregroundStyle(theme.label)]}>{meter.label}</Text>
        <Spacer />
        <Text
          modifiers={[
            font({ textStyle: "body", weight: "semibold" }),
            monospacedDigit(),
            foregroundStyle(ink ?? theme.label),
          ]}
        >
          {`${String(meter.used)}%`}
        </Text>
      </HStack>
      <ProgressView value={Math.min(meter.used, 100) / 100} modifiers={[tint(ink ?? theme.link)]} />
      <Text modifiers={[font({ textStyle: "footnote" }), foregroundStyle(theme.secondaryLabel)]}>
        {reset}
      </Text>
    </VStack>
  );
}
