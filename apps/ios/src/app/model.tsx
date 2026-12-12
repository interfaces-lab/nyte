import { useLocalSearchParams } from "expo-router";
import { ModelPickerScreen } from "../composer/model-picker-screen.tsx";
import { firstParam } from "../ui/route-params.ts";
import { NotFound } from "../ui/not-found.tsx";

/** `/model` picks the default for new chats; `/model?chat=…` picks that chat's model. */
export default function Model() {
  const params = useLocalSearchParams<{ chat?: string; from?: string }>();
  const chat = firstParam(params.chat);

  if (chat === undefined) {
    return (
      <ModelPickerScreen
        target={{ kind: "defaults", fromSettings: firstParam(params.from) === "settings" }}
      />
    );
  }

  if (chat === "") {
    return <NotFound title="No chat here" description="Open the chat, then choose its model." />;
  }

  return <ModelPickerScreen target={{ kind: "chat", chat }} />;
}
