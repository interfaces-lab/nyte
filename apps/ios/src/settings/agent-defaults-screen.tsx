import { useState } from "react";
import { ActionSheetIOS, ScrollView } from "react-native";
import { useHost } from "../computers/host-context.tsx";
import { ModelPickerSheet } from "../composer/model-selector.tsx";
import {
  supportedThinkingLevel,
  THINKING_LABELS,
  thinkingLevelsFor,
} from "../composer/thinking.ts";
import { SettingsGroup, SettingsRow } from "../ui/group.tsx";
import { useDefaultModel } from "./agent-defaults.ts";
import { useDelivery } from "./preferences.ts";
import { ChoiceRow } from "./setting-rows.tsx";

const DELIVERY_FOOTER =
  "Steer: a message you send while the agent works changes its current response. Queue: it waits for the run to end.";

export function AgentDefaultsScreen() {
  const { client, connection } = useHost();
  const { defaults, model, label } = useDefaultModel();
  const delivery = useDelivery();
  const [picking, setPicking] = useState(false);
  const thinking = supportedThinkingLevel(model, defaults.thinking);
  const thinkingStops = thinkingLevelsFor(model);

  return (
    <>
      <ScrollView contentInsetAdjustmentBehavior="automatic">
        <SettingsGroup header={`On ${connection.name}`}>
          <SettingsRow
            label="Model"
            value={label}
            accessory="push"
            onPress={() => setPicking(true)}
          />
          <SettingsRow
            label="Thinking"
            value={THINKING_LABELS[thinking]}
            accessory="menu"
            disabled={thinkingStops.length < 2}
            last
            onPress={() =>
              ActionSheetIOS.showActionSheetWithOptions(
                {
                  title: "Thinking",
                  options: [...thinkingStops.map((level) => THINKING_LABELS[level]), "Cancel"],
                  cancelButtonIndex: thinkingStops.length,
                },
                (index) => {
                  const level = thinkingStops[index];

                  if (level !== undefined) defaults.chooseThinking(model, level);
                },
              )
            }
          />
        </SettingsGroup>
        <SettingsGroup footer={DELIVERY_FOOTER}>
          <ChoiceRow label="While an agent works" setting={delivery} last />
        </SettingsGroup>
      </ScrollView>
      <ModelPickerSheet
        client={client}
        open={picking}
        onClose={() => setPicking(false)}
        selectedModel={model?.ref}
        selectingModel={false}
        modelError={undefined}
        onSelect={async (choice) => {
          defaults.chooseModel(choice);
          setPicking(false);

          return true;
        }}
      />
    </>
  );
}
