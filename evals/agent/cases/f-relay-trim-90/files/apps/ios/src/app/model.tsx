import Slider from "@react-native-community/slider";
import { Pressable, SectionList, Text, View } from "react-native";

import { useLiveFold } from "../live/use-live-fold";
import { hostCall } from "../relay/relay-socket";

const EFFORTS = ["low", "medium", "high", "max"] as const;

/** Picks a chat's model, listed by provider, and how hard it thinks. */
export function ModelScreen({ chat }: { chat: string }) {
  const models = useLiveFold("models.list");
  const sections = Object.entries(Object.groupBy(models.rows, ({ detail }) => detail));
  return (
    <View>
      <SectionList
        renderItem={({ item }) => (
          <Pressable onPress={() => void hostCall("chats.model", { chat, model: item.id })}>
            <Text>{item.title}</Text>
          </Pressable>
        )}
        renderSectionHeader={({ section }) => <Text>{section.title}</Text>}
        sections={sections.map(([title, data = []]) => ({ title, data }))}
      />
      <Slider
        accessibilityLabel="Effort"
        maximumValue={EFFORTS.length - 1}
        onSlidingComplete={(value) => void hostCall("chats.effort", { chat, effort: EFFORTS[value] })}
        step={1}
      />
    </View>
  );
}
