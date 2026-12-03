import { Button, Form, HStack, Image, Picker, Section, Spacer, Text } from "@expo/ui/swift-ui";
import {
  accessibilityHidden,
  disabled,
  font,
  foregroundStyle,
  lineLimit,
  pickerStyle,
  tag,
} from "@expo/ui/swift-ui/modifiers";
import { useHost } from "../computers/host-context.tsx";
import { ModelPickerSheet } from "../composer/model-selector.tsx";
import {
  supportedThinkingLevel,
  THINKING_LABELS,
  thinkingLevelsFor,
} from "../composer/thinking.ts";
import { useTheme } from "../ui/theme.ts";
import { useDefaultModel } from "./agent-defaults.ts";
import { useDelivery } from "./preferences.ts";
import { ChoicePicker, pageModifiers } from "./setting-rows.tsx";

const DELIVERY_FOOTER =
  "Steer: a message you send while the agent works changes its current response. Queue: it waits for the run to end.";

/** The model, thinking level and delivery new agents start with. The model row opens the model picker, which Settings presents outside the form. */
export function AgentDefaultsPage({ onPickModel }: { onPickModel: () => void }) {
  const theme = useTheme();
  const { connection } = useHost();
  const { defaults, model, label } = useDefaultModel();
  const delivery = useDelivery();
  const thinking = supportedThinkingLevel(model, defaults.thinking);
  const thinkingStops = thinkingLevelsFor(model);

  return (
    <Form modifiers={pageModifiers("New Agents", theme)}>
      <Section title={`On ${connection.name}`}>
        <Button onPress={onPickModel}>
          <HStack>
            <Text modifiers={[foregroundStyle(theme.label)]}>Model</Text>
            <Spacer />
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
        </Button>
        <Picker
          label="Thinking"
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
      </Section>
      <Section footer={<Text>{DELIVERY_FOOTER}</Text>}>
        <ChoicePicker label="While an Agent Works" setting={delivery} />
      </Section>
    </Form>
  );
}

/** The existing model picker, choosing the model new agents start with on the active host. */
export function DefaultModelPicker({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { client } = useHost();
  const { defaults, model } = useDefaultModel();

  return (
    <ModelPickerSheet
      client={client}
      open={open}
      onClose={onClose}
      selectedModel={model?.ref}
      selectingModel={false}
      modelError={undefined}
      onSelect={async (choice) => {
        defaults.chooseModel(choice);
        onClose();

        return true;
      }}
    />
  );
}
