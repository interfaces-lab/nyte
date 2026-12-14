import { useLocalSearchParams } from "expo-router";
import { ModelPickerScreen } from "../composer/model-picker-screen.tsx";
import { firstParam } from "../ui/route-params.ts";
import { NotFound } from "../ui/not-found.tsx";

/**
 * `/model` picks the default for new chats, `/model?start=1` the model of the chat New Agent
 * starts next, and `/model?chat=…` that chat's model.
 */
export default function Model() {
  const params = useLocalSearchParams<{ chat?: string; effort?: string; start?: string }>();
  const chat = firstParam(params.chat);

  if (chat === undefined) {
    if (firstParam(params.start) === "1") return <ModelPickerScreen target={{ kind: "start" }} />;

    return (
      <ModelPickerScreen target={{ kind: "defaults", effort: firstParam(params.effort) === "1" }} />
    );
  }

  if (chat === "") {
    return <NotFound title="No chat here" description="Open the chat, then choose its model." />;
  }

  return <ModelPickerScreen target={{ kind: "chat", chat }} />;
}
