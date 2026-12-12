import { useLocalSearchParams } from "expo-router";
import { asId } from "@nyte-ai/schema";
import { ModelPickerScreen } from "../composer/model-picker-screen.tsx";
import { firstParam } from "../ui/route-params.ts";
import { NotFound } from "../ui/not-found.tsx";

const MAIN_HEAD = "main";

/** `/model` picks the default for new agents; `/model?session=…&head=…` picks a chat head's model. */
export default function Model() {
  const params = useLocalSearchParams<{ session?: string; head?: string; from?: string }>();
  const session = firstParam(params.session);
  const head = firstParam(params.head);

  if (session === undefined && head === undefined) {
    return (
      <ModelPickerScreen
        target={{ kind: "defaults", fromSettings: firstParam(params.from) === "settings" }}
      />
    );
  }

  if (session === undefined || session === "" || head === "") {
    return <NotFound title="No chat here" description="Open the chat, then choose its model." />;
  }

  const chat = { session: asId<"session">(session), head: asId<"head">(head ?? MAIN_HEAD) };

  return <ModelPickerScreen target={{ kind: "chat", ...chat }} />;
}
