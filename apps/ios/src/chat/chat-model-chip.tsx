import { Keyboard } from "react-native";
import { router } from "expo-router";
import { chatModelChoice } from "@nyte-ai/sdk/view";
import { ModelChip } from "../composer/model-chip.tsx";
import { modelChipLabel, useModels } from "../composer/remote-models.ts";
import { useActiveChat } from "./active-chat.tsx";

/**
 * The chat's model and effort on its composer's line: its own, else the server's default. A tap
 * opens the model sheet for this chat, as the header's Model… does.
 */
export function ChatModelChip() {
  const active = useActiveChat();
  const models = useModels();
  const chat = active.snapshot?.chat;
  const defaults = models.kind === "ready" ? models.defaults : undefined;
  const choice = chat === undefined ? undefined : chatModelChoice(defaults, chat);

  return (
    <ModelChip
      label={chat === undefined ? undefined : modelChipLabel(models, choice)}
      onPress={() => {
        Keyboard.dismiss();
        router.push({ pathname: "/model", params: { chat: active.id } });
      }}
    />
  );
}
