import { Button, HStack, Image, LabeledContent, Section, Text } from "@expo/ui/swift-ui";
import {
  accessibilityHidden,
  disabled,
  font,
  foregroundStyle,
  lineLimit,
} from "@expo/ui/swift-ui/modifiers";
import { router } from "expo-router";
import {
  chatModelChoice,
  supportedThinkingLevel,
  THINKING_LABELS,
  thinkingLevelsFor,
} from "@nyte-ai/sdk/view";
import { chosenModel, modelChipLabel, useModels } from "../composer/remote-models.ts";
import { useTheme } from "../ui/theme.ts";
import { useDelivery } from "./preferences.ts";
import { ChoicePicker, TileLabel } from "./setting-rows.tsx";

const DELIVERY_FOOTER = "Steer adjusts the current response. Queue waits until the agent finishes.";

/**
 * The server's default for new chats: the model, chosen in the searchable sheet, and its thinking,
 * which applies at once. Delivery is this iPhone's own.
 */
export function AgentDefaultsSection() {
  const theme = useTheme();
  const models = useModels();
  const choice = chatModelChoice(models.kind === "ready" ? models.defaults : undefined, {});
  const chosen = chosenModel(models, choice);
  const model = chosen.option;
  const label = modelChipLabel(models, choice)?.name ?? "Loading…";
  const delivery = useDelivery();
  const thinking = supportedThinkingLevel(model, choice.thinking);
  const controls = [
    {
      title: "Model",
      symbol: "sparkles",
      tile: "purple",
      value: label,
      href: "/model",
      enabled: true,
    },
    {
      title: "Thinking",
      symbol: "brain",
      tile: "indigo",
      value: THINKING_LABELS[thinking],
      href: "/model?effort=1",
      enabled: thinkingLevelsFor(model).length > 1,
    },
  ] as const;

  return (
    <Section title="New Agents" footer={<Text>{DELIVERY_FOOTER}</Text>}>
      {controls.map(({ title, symbol, tile, value, href, enabled }) => (
        <Button key={title} onPress={() => router.push(href)} modifiers={[disabled(!enabled)]}>
          <LabeledContent label={<TileLabel title={title} symbol={symbol} tile={tile} />}>
            <HStack>
              <Text modifiers={[foregroundStyle(theme.secondaryLabel), lineLimit(1)]}>{value}</Text>
              <Image
                systemName="chevron.right"
                modifiers={[
                  font({ textStyle: "footnote", weight: "semibold" }),
                  foregroundStyle(theme.tertiaryLabel),
                  accessibilityHidden(),
                ]}
              />
            </HStack>
          </LabeledContent>
        </Button>
      ))}
      <ChoicePicker
        label={<TileLabel title="While Working" symbol="arrow.turn.up.right" tile="teal" />}
        setting={delivery}
      />
    </Section>
  );
}
