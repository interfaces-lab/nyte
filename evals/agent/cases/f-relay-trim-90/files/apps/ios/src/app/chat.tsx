import { useState } from "react";
import { Button, FlatList, Text, TextInput, View } from "react-native";

import { useLiveFold } from "../live/use-live-fold";
import { hostCall } from "../relay/relay-socket";

/** One chat: its messages, the run's Stop button and the message box. */
export function ChatScreen({ chat }: { chat: string }) {
  const messages = useLiveFold(`chats.read/${chat}`);
  const [draft, setDraft] = useState("");
  const isRunning = messages.rows.at(-1)?.detail === "running";
  const send = async () => {
    const text = draft.trim();
    if (text === "") return;
    setDraft("");
    const answer = await hostCall("chats.send", { chat, text });
    if (answer.kind === "failed") setDraft(text);
  };
  return (
    <View style={{ flex: 1 }}>
      <FlatList
        data={messages.rows.toReversed()}
        inverted
        renderItem={({ item }) => <Text selectable>{item.title}</Text>}
      />
      <TextInput multiline onChangeText={setDraft} placeholder="Message" value={draft} />
      {isRunning && <Button onPress={() => void hostCall("chats.stop", { chat })} title="Stop" />}
      <Button onPress={() => void send()} title="Send" />
    </View>
  );
}
