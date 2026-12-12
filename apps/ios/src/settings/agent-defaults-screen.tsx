import { Button, HStack, Image, LabeledContent, Picker, Section, Text } from "@expo/ui/swift-ui";
import {
  accessibilityHidden,
  disabled,
  font,
  foregroundStyle,
  lineLimit,
  pickerStyle,
  tag,
} from "@expo/ui/swift-ui/modifiers";
import { router } from "expo-router";
import {
  supportedThinkingLevel,
  THINKING_LABELS,
  thinkingLevelsFor,
} from "../composer/thinking.ts";
import { useTheme } from "../ui/theme.ts";
import { useDefaultModel } from "./agent-defaults.ts";
import { useDelivery } from "./preferences.ts";
import { ChoicePicker, TileLabel } from "./setting-rows.tsx";

const DELIVERY_FOOTER = "Steer adjusts the current response. Queue waits until the agent finishes.";

/** Model selection uses the searchable sheet. Thinking and delivery are immediate choices. */
export function AgentDefaultsSection() {
  const theme = useTheme();
  const { defaults, model, label } = useDefaultModel();
  const delivery = useDelivery();
  const thinking = supportedThinkingLevel(model, defaults.thinking);
  const thinkingStops = thinkingLevelsFor(model);

  return (
    <Section title="New Agents" footer={<Text>{DELIVERY_FOOTER}</Text>}>
      <Button onPress={() => router.push("/model?from=settings")}>
        <LabeledContent label={<TileLabel title="Model" symbol="sparkles" tile="purple" />}>
          <HStack>
            <Text modifiers={[foregroundStyle(theme.secondaryLabel), lineLimit(1)]}>{label}</Text>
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
      <Picker
        label={<TileLabel title="Thinking" symbol="brain" tile="indigo" />}
        selection={thinking}
        onSelectionChange={(level) => defaults.chooseThinking(model, level)}
        modifiers={[pickerStyle("menu"), disabled(thinkingStops.length < 2)]}
      >
        {thinkingStops.map((level) => (
          <Text key={level} modifiers={[tag(level)]}>
            {THINKING_LABELS[level]}
          </Text>
        ))}
      </Picker>
      <ChoicePicker
        label={<TileLabel title="While Working" symbol="arrow.turn.up.right" tile="teal" />}
        setting={delivery}
      />
    </Section>
  );
}
