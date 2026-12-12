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
import type { StoreThinking } from "@nyte-ai/sdk/server";
import {
  chatModelChoice,
  modelRefFor,
  supportedThinkingLevel,
  THINKING_LABELS,
  thinkingLevelsFor,
} from "@nyte-ai/sdk/view";
import { describeError } from "../computers/connection.ts";
import { useConnection } from "../computers/host-context.tsx";
import { chosenModel, modelChipLabel, useModels } from "../composer/remote-models.ts";
import { useTheme } from "../ui/theme.ts";
import { toast } from "../ui/toast.tsx";
import { useDelivery } from "./preferences.ts";
import { ChoicePicker, TileLabel } from "./setting-rows.tsx";

const DELIVERY_FOOTER = "Steer adjusts the current response. Queue waits until the agent finishes.";

/**
 * The server's default for new chats: the model, chosen in the searchable sheet, and its thinking,
 * which applies at once. Delivery is this iPhone's own.
 */
export function AgentDefaultsSection() {
  const theme = useTheme();
  const connection = useConnection();
  const models = useModels();
  const choice = chatModelChoice(models.kind === "ready" ? models.defaults : undefined, {});
  const chosen = chosenModel(models, choice);
  const model = chosen.option;
  const label = modelChipLabel(models, choice)?.name ?? "Loading…";
  const delivery = useDelivery();
  const thinking = supportedThinkingLevel(model, choice.thinking);
  const thinkingStops = thinkingLevelsFor(model);

  const chooseThinking = (level: StoreThinking) => {
    if (model === undefined) return;
    connection
      .call("models.set_default", { model: modelRefFor(model, chosen.modes), thinking: level })
      .catch((cause: unknown) => toast.error("Couldn't change the thinking", describeError(cause)));
  };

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
        onSelectionChange={chooseThinking}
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
